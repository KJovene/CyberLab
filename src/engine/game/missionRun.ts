import { createDefaultRegistry } from "../commands/registry";
import type { GameHooks } from "../commands/types";
import { EventLog } from "../events/eventLog";
import { ShellSession, type ExecOutput } from "../shell/session";
import { performNetCall } from "../net/netCalls";
import {
  INVALID_CALL_MESSAGE,
  isNetCall,
  isValidNetCall,
  MAX_RUN_SCRIPT_CALLS,
  MAX_SCRIPT_CALLS,
  normalizeNetCall,
  RUN_CALL_LIMIT_MESSAGE,
  SCRIPT_CALL_LIMIT_MESSAGE,
  type NetCall,
  type NetResult,
} from "../net/types";
import type { MissionDefinition, MissionPhase } from "./missionTypes";
import {
  asRunAction,
  MAX_RUN_SCRIPT_CHARS,
  MAX_TRANSCRIPT_ENTRIES,
  scriptCommandLine,
  scriptPathLang,
  truncateScriptOutput,
  type RunAction,
  type SavedAction,
  type ScriptLang,
  type TranscriptEntry,
} from "./runActions";

export { ReplayBudgetError } from "../shell/budget";
import { ReplayBudgetError } from "../shell/budget";

type ScriptAction = Extract<RunAction, { type: "script" }>;
/** Action journalisée par une entrée du joueur (le script a son propre chemin : `endScript`). */
type PlayerAction = Exclude<RunAction, ScriptAction>;

/** Script en cours : appels déjà enregistrés et taille de leur JSON. */
type ActiveScript = { lang: ScriptLang; file: string; calls: NetCall[]; callChars: number };

const RUN_SIZE_MESSAGE = "CyberLab : journal des scripts de la partie plein (recommence la mission pour repartir de zéro)";

const SCRIPT_RUNNING_MESSAGE =
  "(CyberLab) un script est en cours d'exécution — attends sa fin ou arrête-le (Ctrl+C).";

/** Script refusé : un programme interactif (ssh…) attend une saisie. */
export const SCRIPT_DURING_MODE_MESSAGE =
  "un programme interactif (ssh…) attend ta réponse : termine-le ou interromps-le (Ctrl+C) avant de lancer un script.";
/** Script refusé : la session est ouverte sur une autre machine (les scripts tournent sur kali). */
export const SCRIPT_REMOTE_MESSAGE =
  "tes scripts s'exécutent sur ta machine (kali) : tape « exit » pour y revenir avant de lancer un script.";

const limit = (message: string): NetResult => ({ ok: false, error: "limit", message });

/** Code de sortie enregistrable (0 à 255). */
const exitStatus = (code: number) => (Number.isInteger(code) && code >= 0 && code <= 255 ? code : 1);

/** Taille du JSON d'une action `script` sans appels ni sortie (code de sortie à 3 chiffres au pire). */
function scriptSkeletonChars(lang: ScriptLang, file: string): number {
  return JSON.stringify({ type: "script", lang, file, calls: [], stdout: "", stderr: "", exitCode: 255 } satisfies ScriptAction)
    .length;
}

export class MissionRun implements GameHooks {
  readonly session: ShellSession;
  readonly events: EventLog;

  private readonly log: SavedAction[] = [];
  /** Transcript depuis le dernier `clear`, limité aux `MAX_TRANSCRIPT_ENTRIES` dernières entrées. */
  private entries: TranscriptEntry[] = [];
  private depth = 0;
  private readonly keepTranscript: boolean;
  private script: ActiveScript | null = null;
  /** Appels réseau des actions `script` du journal (sans le script en cours). */
  private runCalls = 0;
  /** Taille cumulée du JSON des actions `script` du journal. */
  private scriptChars = 0;
  /** Abonnés de `subscribe` : prévenus à chaque événement et à la fin d'un script. */
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly def: MissionDefinition,
    opts: { clock?: () => Date; keepTranscript?: boolean; shouldStop?: () => boolean } = {},
  ) {
    this.keepTranscript = opts.keepTranscript ?? true;
    const clock = opts.clock ?? (() => new Date());
    this.events = new EventLog();
    this.session = new ShellSession({
      world: def.createWorld(clock),
      events: this.events,
      registry: createDefaultRegistry(),
      game: this,
      shouldStop: opts.shouldStop,
    });
  }

  phase(): MissionPhase {
    return this.events.some((e) => e.type === "flag_submitted" && e.correct) ? "captured" : "attack";
  }

  objectives(): { id: string; label: string; done: boolean; current: boolean; guide?: string }[] {
    const all = this.events.all();
    let currentFound = false;
    return this.def.objectives.map((o) => {
      const done = o.isDone(all);
      const current = !done && !currentFound;
      if (current) currentFound = true;
      return { id: o.id, label: o.label, done, current, guide: o.guide };
    });
  }

  pathsAchieved(): string[] {
    const all = this.events.all();
    return this.def.paths.filter((p) => p.achieved(all)).map((p) => p.id);
  }

  hintsUsed(): number {
    return this.events.all().filter((e) => e.type === "hint_used").length;
  }

  execute(line: string): ExecOutput {
    const prompt = this.session.prompt();
    const outer = this.depth === 0;
    // Saisie masquée (mot de passe) : journalisée pour le rejeu, mais absente du transcript.
    const shown = this.session.inputMasked() ? "" : line;
    // Ligne vide au shell : ni action ni journal (permise même pendant un script). Un programme
    // interactif, lui, la lit (mot de passe vide) : elle est journalisée comme les autres.
    if (line.trim() === "" && !this.session.inMode()) return this.nested(() => this.session.execute(line));
    return this.journaled(
      () => {
        const output = this.session.execute(line);
        if (outer && this.keepTranscript) this.record({ prompt, line: shown, output });
        return { result: output, action: { type: "cmd", line } };
      },
      () => ({ stdout: "", stderr: SCRIPT_RUNNING_MESSAGE, exitCode: 1, clear: false }),
    );
  }

  /**
   * Ctrl+C au terminal. Sans programme interactif en attente : sans effet ni journal (l'interface affiche
   * seulement « ^C »). Sinon le programme est interrompu (`session.interrupt()`) et l'action `interrupt`
   * journalisée ; le transcript montre l'invite suivie de « ^C ».
   */
  interrupt(): ExecOutput {
    const idle = (): ExecOutput => ({ stdout: "", stderr: "", exitCode: 0, clear: false });
    const outer = this.depth === 0;
    return this.journaled(
      () => {
        if (!this.session.inMode()) return { result: idle(), action: null };
        const prompt = this.session.prompt();
        const output = this.session.interrupt();
        if (outer && this.keepTranscript) this.record({ prompt, line: "^C", output });
        return { result: output, action: { type: "interrupt" } };
      },
      idle,
    );
  }

  /** Exécute `fn` comme une étape interne (une commande appelée par une autre n'est pas journalisée). */
  private nested<T>(fn: () => T): T {
    this.depth++;
    try {
      return fn();
    } finally {
      this.depth--;
    }
  }

  /**
   * Point de passage unique de toute action du joueur journalisée (commande, indice, et celles à venir) :
   * pendant un script, elle est refusée sans effet ni journal (`refused`) — les appels d'un script émettent
   * leurs événements au fil de l'eau mais son action n'est journalisée qu'à la fin : une action intercalée
   * serait rejouée avant eux. Sinon `perform` s'exécute ; l'action renvoyée est journalisée si l'entrée
   * vient du joueur (pas d'une commande appelée par une autre).
   */
  private journaled<T>(perform: () => { result: T; action: PlayerAction | null }, refused: () => T): T {
    const outer = this.depth === 0;
    if (outer && this.script !== null) return refused();
    const { result, action } = this.nested(perform);
    if (outer && action) this.log.push(action);
    return result;
  }

  private record(entry: TranscriptEntry): void {
    if (entry.output.clear) {
      this.entries = [];
      return;
    }
    this.entries.push(entry);
    if (this.entries.length > MAX_TRANSCRIPT_ENTRIES) this.entries.shift();
  }

  /**
   * Raison pour laquelle un script ne peut pas démarrer maintenant, sinon `null` : un programme interactif
   * attend une saisie, ou la session est ouverte sur une autre machine (les scripts tournent sur kali).
   */
  scriptBlocked(): string | null {
    if (this.session.inMode()) return SCRIPT_DURING_MODE_MESSAGE;
    if (this.session.remote) return SCRIPT_REMOTE_MESSAGE;
    return null;
  }

  /** Vrai entre `beginScript` et `endScript`. */
  scriptRunning(): boolean {
    return this.script !== null;
  }

  /**
   * Début d'un script du joueur lancé pendant la mission (un seul à la fois). `file` : chemin valide
   * de la bibliothèque, d'extension conforme au langage.
   */
  beginScript(lang: ScriptLang, file: string): void {
    if (this.script) throw new Error("Un script est déjà en cours.");
    const blocked = this.scriptBlocked();
    if (blocked !== null) throw new Error(blocked);
    if (scriptPathLang(file) !== lang) throw new Error(`Chemin de script invalide : ${file}`);
    this.script = { lang, file, calls: [], callChars: 0 };
  }

  /**
   * Appel réseau du script en cours : exécuté sur le monde et enregistré pour le rejeu. Refusé
   * (`limit`, sans effet ni enregistrement) au-delà de 500 appels par script, de 5 000 par partie,
   * de la taille du journal, ou si l'appel est invalide ou trop gros.
   */
  netCall(call: NetCall): NetResult {
    const script = this.script;
    if (!script) throw new Error("Aucun script en cours.");
    if (script.calls.length >= MAX_SCRIPT_CALLS) return limit(SCRIPT_CALL_LIMIT_MESSAGE);
    if (this.runCalls + script.calls.length >= MAX_RUN_SCRIPT_CALLS) return limit(RUN_CALL_LIMIT_MESSAGE);
    if (!isNetCall(call)) return limit(INVALID_CALL_MESSAGE);
    const recorded = normalizeNetCall(call);
    if (!isValidNetCall(recorded)) return limit(INVALID_CALL_MESSAGE);
    // +1 : la virgule qui le sépare du précédent dans la liste.
    const size = JSON.stringify(recorded).length + 1;
    const total = this.scriptChars + scriptSkeletonChars(script.lang, script.file) + script.callChars + size;
    if (total > MAX_RUN_SCRIPT_CHARS) return limit(RUN_SIZE_MESSAGE);
    script.calls.push(recorded);
    script.callChars += size;
    return performNetCall(this.session.world, this.events, recorded);
  }

  /**
   * Fin du script en cours : ajoute l'action `script` (sortie tronquée) au journal et une entrée
   * `python <fichier>` (ou `node <fichier>`) au transcript.
   */
  endScript(result: { stdout: string; stderr: string; exitCode: number }): void {
    const script = this.script;
    if (!script) throw new Error("Aucun script en cours.");
    this.script = null;
    const exitCode = exitStatus(result.exitCode);
    const base: ScriptAction = { type: "script", lang: script.lang, file: script.file, calls: script.calls, stdout: "", stderr: "", exitCode };
    const room = MAX_RUN_SCRIPT_CHARS - this.scriptChars - JSON.stringify(base).length;
    const { stdout, stderr } = fitOutputs(result.stdout, result.stderr, Math.max(room, 0));
    const action: ScriptAction = { ...base, stdout, stderr };
    // Journal plein : seul un script sans appel peut ne pas y tenir, il n'a alors aucun effet à rejouer.
    if (room >= 0) this.logScript(action);
    if (this.keepTranscript) {
      this.record({ prompt: this.session.prompt(), line: scriptCommandLine(action.lang, action.file), output: { stdout, stderr, exitCode, clear: false } });
    }
    // Aucun événement n'accompagne l'ajout de l'action : les abonnés (sauvegarde, affichage) sont prévenus ici.
    for (const fn of [...this.listeners]) fn();
  }

  private logScript(action: ScriptAction): void {
    this.log.push(action);
    this.runCalls += action.calls.length;
    this.scriptChars += JSON.stringify(action).length;
  }

  /** Rejoue les appels réseau enregistrés d'un script (jamais son code). */
  private replayScript(action: ScriptAction, shouldStop?: () => boolean): void {
    for (const call of action.calls) {
      if (shouldStop?.()) throw new ReplayBudgetError();
      performNetCall(this.session.world, this.events, call);
    }
    this.logScript(action);
    if (this.keepTranscript) {
      const { stdout, stderr, exitCode } = action;
      this.record({ prompt: this.session.prompt(), line: scriptCommandLine(action.lang, action.file), output: { stdout, stderr, exitCode, clear: false } });
    }
  }

  /** Journal à sauvegarder ; les éléments inconnus d'une sauvegarde restaurée y restent, à leur place. */
  actions(): readonly SavedAction[] {
    return this.log;
  }

  transcript(): readonly TranscriptEntry[] {
    return this.entries;
  }

  progress(): { done: number; total: number; captured: boolean } {
    const o = this.objectives();
    return { done: o.filter((x) => x.done).length, total: o.length, captured: this.phase() === "captured" };
  }

  /**
   * Rejoue un journal d'actions sur une partie neuve. Les éléments inconnus ou mal formés sont
   * conservés tels quels dans `actions()` (une nouvelle sauvegarde ne les perd pas), sans effet.
   */
  static restore(
    def: MissionDefinition,
    actions: readonly SavedAction[],
    opts: { clock?: () => Date; keepTranscript?: boolean; shouldStop?: () => boolean } = {},
  ): MissionRun {
    const run = new MissionRun(def, opts);
    for (const a of actions) {
      if (opts.shouldStop?.()) throw new ReplayBudgetError();
      const known = asRunAction(a);
      if (known === null) {
        run.log.push(a);
        continue;
      }
      switch (known.type) {
        case "cmd":
          run.execute(known.line);
          break;
        case "hint":
          run.requestHint();
          break;
        case "interrupt":
          run.interrupt();
          break;
        case "script":
          run.replayScript(known, opts.shouldStop);
          break;
        default:
          assertNever(known);
      }
    }
    return run;
  }

  submitFlag(flag: string): boolean {
    const correct = flag.trim() === this.def.flag;
    this.events.emit({ type: "flag_submitted", correct });
    return correct;
  }

  requestHint(): { objectiveLabel: string; level: number; text: string } | null {
    return this.journaled(
      () => {
        const result = this.giveHint();
        return { result, action: result ? { type: "hint" } : null };
      },
      () => null,
    );
  }

  private giveHint(): { objectiveLabel: string; level: number; text: string } | null {
    const current = this.objectives().find((o) => o.current);
    if (!current) return null;
    const def = this.def.objectives.find((o) => o.id === current.id);
    if (!def) return null;
    const used = this.events.all().filter((e) => e.type === "hint_used" && e.objectiveId === current.id).length;
    const level = Math.min(used + 1, 3);
    this.events.emit({ type: "hint_used", objectiveId: current.id, level });
    return { objectiveLabel: def.label, level, text: def.hints[level - 1] };
  }

  /** Prévient `fn` à chaque événement du monde et à la fin de chaque script (action journalisée). */
  subscribe(fn: () => void): () => void {
    const listener = () => fn();
    this.listeners.add(listener);
    const off = this.events.subscribe(listener);
    return () => {
      off();
      this.listeners.delete(listener);
    };
  }
}

function assertNever(x: never): never {
  throw new Error(`Action non gérée : ${JSON.stringify(x)}`);
}

/**
 * Sorties d'un script tronquées à `MAX_SCRIPT_OUTPUT` chacune, et dont le JSON tient ensemble dans
 * `room` caractères en plus des deux chaînes vides : le flux le plus court garde ce qu'il peut, l'autre
 * prend le reste.
 */
function fitOutputs(stdout: string, stderr: string, room: number): { stdout: string; stderr: string } {
  const extra = (t: string) => JSON.stringify(t).length - 2;
  let out = truncateScriptOutput(stdout);
  let err = truncateScriptOutput(stderr);
  if (extra(out) + extra(err) <= room) return { stdout: out, stderr: err };
  const half = Math.floor(room / 2);
  if (extra(err) <= half) out = truncateScriptOutput(stdout, room - extra(err) + 2);
  else if (extra(out) <= half) err = truncateScriptOutput(stderr, room - extra(out) + 2);
  else {
    out = truncateScriptOutput(stdout, half + 2);
    err = truncateScriptOutput(stderr, room - extra(out) + 2);
  }
  return { stdout: out, stderr: err };
}
