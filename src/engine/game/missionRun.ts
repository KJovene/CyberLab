import { createDefaultRegistry } from "../commands/registry";
import type { GameHooks } from "../commands/types";
import { EventLog } from "../events/eventLog";
import { SimClock } from "../world/clock";
import { outputChunks, ShellSession, type ExecOutput } from "../shell/session";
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
import { VfsError, vfsMessage } from "../world/vfs";
import { checkFix as runFixCheck, FIX_REFUSED, fixOriginals, type FixReport } from "./fix";
import type { FixEdit, FixFile, MissionDefinition, MissionPhase } from "./missionTypes";
import {
  asRunAction,
  isBashScriptPath,
  MAX_FIX_CONTENT_BYTES,
  fileWriteBytes,
  MAX_RUN_FILE_BYTES,
  MAX_RUN_FIX_CHARS,
  MAX_RUN_SCRIPT_CHARS,
  MAX_TRANSCRIPT_ENTRIES,
  scriptCommandLine,
  scriptPathLang,
  truncateScriptOutput,
  type RunAction,
  type SavedAction,
  type ScriptLang,
  type TranscriptEntry,
  utf8Bytes,
} from "./runActions";

export { ReplayBudgetError } from "../shell/budget";
import { ReplayBudgetError } from "../shell/budget";

type ScriptAction = Extract<RunAction, { type: "script" }>;
type FixEditAction = Extract<RunAction, { type: "fix-edit" }>;
type FileWriteAction = Extract<RunAction, { type: "file-write" }>;

/** Écriture d'un fichier de l'onglet Code dans la machine : `changed` faux si le fichier avait déjà ce contenu. */
export type FileWriteResult = { ok: true; changed: boolean } | { ok: false; message: string };

/** Messages d'une écriture refusée (`writeFile`). */
export const FILE_WRITE_REFUSED = {
  path: "(CyberLab) nom de script invalide : un fichier .sh de ~/scripts (lettres, chiffres, _ . / -).",
  tooLarge: `(CyberLab) script trop volumineux pour ta machine (${MAX_FIX_CONTENT_BYTES / 1000} Ko au plus).`,
  logFull: "(CyberLab) journal des fichiers de la partie plein : recommence la mission pour repartir de zéro.",
  scriptRunning: "(CyberLab) un script est en cours d'exécution — attends sa fin ou arrête-le (Ctrl+C).",
} as const;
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

/** État de la phase de correction d'une partie. */
export interface FixState {
  /** Une vérification a validé la correction (acquis pour la partie). */
  validated: boolean;
  /** Le correctif de référence a été affiché. */
  revealed: boolean;
  /** … avant la première validation (bonus de correction divisé par deux). */
  revealedBeforeValidation: boolean;
  /** Meilleur nombre de renforcements passés lors d'une vérification validée. */
  hardening: number;
  lastReport: FixReport | null;
}

/** Fichier corrigeable et son contenu actuel (dernière modification, sinon contenu d'origine). */
export type FixFileState = FixFile & { content: string; edited: boolean };

export type FixActionResult = { ok: true } | { ok: false; message: string };

const fixKey = (host: string, path: string) => `${host}\n${path}`;

/**
 * Options d'une partie (neuve ou rejouée). `startedAt` est obligatoire (le moteur ne lit jamais l'heure
 * réelle), sauf avec une horloge imposée `clock`.
 */
export type RunOptions = { keepTranscript?: boolean; shouldStop?: () => boolean } & (
  | {
      /**
       * Date de début de la partie : départ de l'horloge simulée (`SimClock`), la même au navigateur et au
       * serveur (enregistrée avec la partie).
       */
      startedAt: Date;
      clock?: undefined;
    }
  | {
      /**
       * Horloge imposée, pour les tests uniquement (jamais en production) : remplace l'horloge simulée ;
       * `startedAt` vaut alors par défaut sa première lecture.
       */
      clock: () => Date;
      startedAt?: Date;
    }
);

/** Les modifications de correction ne lisent jamais l'heure : elles n'avancent pas l'horloge (voir `tick`). */
const advancesClock = (a: SavedAction) => a.type !== "fix-edit";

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
  /** Rejeu d'un journal (`restore`) : les lignes journalisées sont déjà développées (`!!`, `!n`). */
  private replaying = false;
  private readonly keepTranscript: boolean;
  private script: ActiveScript | null = null;
  /** Appels réseau des actions `script` du journal (sans le script en cours). */
  private runCalls = 0;
  /** Taille cumulée du JSON des actions `script` du journal. */
  private scriptChars = 0;
  /** Abonnés de `subscribe` : prévenus à chaque événement, à la fin d'un script et à chaque action de correction. */
  private readonly listeners = new Set<() => void>();
  private readonly shouldStop?: () => boolean;
  /** Date de début de la partie, en millisecondes (départ de l'horloge simulée). */
  private readonly startMs: number;
  private readonly clock: SimClock;
  /** Actions du journal qui avancent l'horloge (toutes sauf `fix-edit`, voir `tick`). */
  private clockSteps = 0;

  /** Poids cumulé des actions `file-write` du journal (`fileWriteBytes`). */
  private fileBytes = 0;

  /** Phase de correction : dernière version de chaque fichier modifié (ordre de première modification). */
  private readonly edits = new Map<string, FixEdit>();
  /** Taille cumulée du JSON des actions `fix-edit` du journal. */
  private fixChars = 0;
  /**
   * Actions `fix-edit` journalisées depuis la dernière vérification, par fichier, avec le contenu du
   * fichier avant elles (`null` : jamais modifié). Une nouvelle modification du même fichier les remplace
   * sur place (voir `editFix`).
   */
  private readonly pendingEdits = new Map<string, { action: FixEditAction; before: string | null }>();
  private fix: Omit<FixState, "lastReport"> = { validated: false, revealed: false, revealedBeforeValidation: false, hardening: 0 };
  private lastReport: FixReport | null = null;
  /** Modifications vérifiées par `lastReport` : une vérification sans changement réutilise le rapport. */
  private lastCheckedEdits: string | null = null;
  private originals: Map<string, string> | null = null;

  constructor(
    private readonly def: MissionDefinition,
    opts: RunOptions,
  ) {
    this.keepTranscript = opts.keepTranscript ?? true;
    this.shouldStop = opts.shouldStop;
    this.startMs = (opts.startedAt ?? opts.clock!()).getTime();
    const sim = new SimClock(new Date(this.startMs));
    this.clock = sim;
    this.events = new EventLog();
    this.session = new ShellSession({
      world: def.createWorld(opts.clock ?? (() => sim.now())),
      events: this.events,
      registry: createDefaultRegistry(),
      game: this,
      shouldStop: opts.shouldStop,
    });
  }

  /** Partie neuve commencée à `startedAt` (le navigateur l'envoie à la première sauvegarde). */
  static create(def: MissionDefinition, opts: RunOptions & { startedAt: Date }): MissionRun {
    return new MissionRun(def, opts);
  }

  /** Date de début de la partie (copie). */
  get startedAt(): Date {
    return new Date(this.startMs);
  }

  phase(): MissionPhase {
    if (!this.events.some((e) => e.type === "flag_submitted" && e.correct)) return "attack";
    return this.fix.validated ? "fixed" : "captured";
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
        // Ligne du joueur : `!!`/`!n` développés ici, et c'est la ligne développée qui est journalisée.
        // Le rejeu ne dépend donc jamais de l'historique (qui contient aussi les lignes prises en charge
        // par l'interface, absentes du journal) ; il ne redéveloppe rien.
        const { output, line: executed } = this.session.executeLine(line, { history: outer && !this.replaying });
        if (outer && this.keepTranscript) this.record({ prompt, line: shown, output });
        return { result: output, action: executed === null ? null : { type: "cmd", line: executed } };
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
    if (outer) this.tick();
    const { result, action } = this.nested(perform);
    if (outer && action) this.append(action);
    return result;
  }

  /**
   * Horloge de l'action du joueur qui commence : un pas après la dernière action du journal qui avance
   * l'horloge. L'heure ne dépend que de `startedAt` et du nombre d'actions du journal autres que `fix-edit`
   * (la n-ième s'exécute à `startedAt` + n pas), au navigateur comme au rejeu : une entrée finalement non
   * journalisée (ligne refusée, Ctrl+C sans programme) n'avance pas l'heure des actions suivantes. Les
   * `fix-edit` ne comptent pas : `editFix` les fusionne ou les retire du journal après coup, y compris au
   * milieu (une commande peut les suivre) ; elles ne lisent jamais l'heure (la vérification tourne à
   * `FIX_CLOCK`).
   */
  private tick(): void {
    this.clock.rewind(this.clockSteps);
    this.clock.tick();
  }

  /** Ajoute une action au journal (le seul ajout en fin de journal). */
  private append(action: SavedAction): void {
    this.log.push(action);
    if (advancesClock(action)) this.clockSteps++;
  }

  private record(entry: TranscriptEntry): void {
    if (entry.output.clear) {
      // Écran effacé : seule reste la sortie qui suit `clear` sur la même ligne (`clear; ls`).
      this.entries = outputChunks(entry.output).length > 0 ? [entry] : [];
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
    // Le script est une action : ses appels voient l'heure de l'action qu'il ajoutera au journal.
    this.tick();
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
    this.notify();
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }

  private logScript(action: ScriptAction): void {
    this.append(action);
    this.runCalls += action.calls.length;
    this.scriptChars += JSON.stringify(action).length;
  }

  /** Rejoue les appels réseau enregistrés d'un script (jamais son code). */
  private replayScript(action: ScriptAction, shouldStop?: () => boolean): void {
    this.tick();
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
    return { done: o.filter((x) => x.done).length, total: o.length, captured: this.phase() !== "attack" };
  }

  /**
   * Rejoue un journal d'actions sur une partie neuve. Les éléments inconnus ou mal formés sont
   * conservés tels quels dans `actions()` (une nouvelle sauvegarde ne les perd pas), sans effet.
   */
  static restore(
    def: MissionDefinition,
    actions: readonly SavedAction[],
    opts: RunOptions,
  ): MissionRun {
    const run = new MissionRun(def, opts);
    run.replaying = true;
    for (const a of actions) {
      if (opts.shouldStop?.()) throw new ReplayBudgetError();
      const known = asRunAction(a);
      if (known === null) {
        run.append(a);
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
        // Une écriture refusée (chemin invalide, trop gros…) est écartée du journal, sans effet.
        case "file-write":
          run.writeFile(known.path, known.content);
          break;
        case "script":
          run.replayScript(known, opts.shouldStop);
          break;
        // Une action de correction refusée (avant la capture…) est écartée du journal, sans effet.
        case "fix-edit":
          run.editFix(known.host, known.path, known.content);
          break;
        case "fix-check":
          run.checkFix();
          break;
        case "fix-reveal":
          run.revealFix();
          break;
        default:
          assertNever(known);
      }
    }
    run.replaying = false;
    return run;
  }

  /** Décision de la porte pour un journal de cette longueur (il ne fait que grandir) : une boucle de submit la relit une fois. */
  private gateMemo: { length: number; result: string | null } | null = null;

  submitGate(): string | null {
    if (!this.def.submitGate) return null;
    const all = this.events.all();
    if (this.gateMemo?.length !== all.length) {
      const open = !all.some((e) => e.type === "flag_submitted" && e.correct);
      this.gateMemo = { length: all.length, result: open ? this.def.submitGate(all) : null };
    }
    return this.gateMemo.result;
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

  // --- Fichiers de l'onglet Code (scripts bash) ---

  /** Contenu de `~/scripts/<path>` sur la machine du joueur, ou `null` (absent, dossier, illisible). */
  scriptFile(path: string): string | null {
    const { cred, home } = this.session.login;
    const vfs = this.session.world.attacker.vfs;
    const abs = `${home}/scripts/${path}`;
    try {
      return vfs.stat(abs, cred)?.kind === "file" ? vfs.read(abs, cred) : null;
    } catch (e) {
      if (e instanceof VfsError) return null;
      throw e;
    }
  }

  /**
   * Contenu de la dernière action `file-write` du journal pour `path` (`null` : jamais écrit par l'onglet
   * Code). Si la machine a encore ce contenu, sa copie n'a pas été modifiée au terminal depuis.
   */
  lastFileWrite(path: string): string | null {
    for (let i = this.log.length - 1; i >= 0; i--) {
      const a = asRunAction(this.log[i]);
      if (a?.type === "file-write" && a.path === path) return a.content;
    }
    return null;
  }

  /**
   * Écrit `content` dans `~/scripts/<path>` de la machine du joueur, avec son identité (action `file-write`) :
   * dossiers manquants créés (0755), fichier créé en 0644, fichier existant réécrit (droits gardés). Comme
   * une action du joueur, elle avance l'horloge. Sans changement (même contenu) : rien n'est journalisé, sauf
   * au rejeu, qui applique chaque écriture du journal à sa place (voir plus bas).
   * Plusieurs enregistrements du même fichier à la suite, sans autre action entre eux, n'en font qu'une : la
   * dernière action du journal est remplacée sur place, au même instant, sans nouvel événement (son rejeu
   * donne le même monde : rien ne s'est passé entre elles). Refusée sans effet : chemin hors des règles
   * (`.sh` sous `~/scripts`), plus de 100 000 octets, journal des fichiers plein, script en cours, écriture
   * impossible dès le premier dossier (droits).
   */
  writeFile(path: string, content: string): FileWriteResult {
    const refuse = (message: string): FileWriteResult => ({ ok: false, message });
    if (this.depth === 0 && this.script !== null) return refuse(FILE_WRITE_REFUSED.scriptRunning);
    if (!isBashScriptPath(path)) return refuse(FILE_WRITE_REFUSED.path);
    if (utf8Bytes(content) > MAX_FIX_CONTENT_BYTES) return refuse(FILE_WRITE_REFUSED.tooLarge);
    // Au rejeu, toute écriture journalisée est appliquée, même sans changement : une écriture fusionnée en
    // direct (W, commande, W+a, puis W remplace W+a sur place) retrouve un fichier qui contient déjà W ;
    // l'écarter décalerait l'horloge de toutes les actions suivantes et perdrait l'événement de W+a.
    if (!this.replaying && this.scriptFile(path) === content) return { ok: true, changed: false };
    const action: FileWriteAction = { type: "file-write", path, content };
    const size = fileWriteBytes(action);
    const last = this.log[this.log.length - 1];
    const previous = !this.replaying && last?.type === "file-write" && asRunAction(last) !== null && (last as FileWriteAction).path === path ? (last as FileWriteAction) : null;
    const bytes = this.fileBytes - (previous ? fileWriteBytes(previous) : 0) + size;
    if (bytes > MAX_RUN_FILE_BYTES) return refuse(FILE_WRITE_REFUSED.logFull);
    // Même instant que l'action remplacée ; sinon le pas suivant de l'horloge.
    if (previous) {
      this.clock.rewind(this.clockSteps - 1);
      this.clock.tick();
    } else this.tick();
    const done = this.depositFile(path, content, previous === null);
    if (!done.changed) return refuse(done.message!);
    if (previous) this.log[this.log.length - 1] = action;
    else this.append(action);
    this.fileBytes = bytes;
    this.notify();
    return done.message === undefined ? { ok: true, changed: true } : refuse(done.message);
  }

  /**
   * Écrit le fichier dans le monde ; `changed` : le monde a changé (même si l'écriture du fichier a échoué
   * après la création d'un dossier : l'action est alors journalisée, son rejeu refait la même chose).
   */
  private depositFile(path: string, content: string, emit: boolean): { changed: boolean; message?: string } {
    const { cred, home } = this.session.login;
    const host = this.session.world.attacker;
    const vfs = host.vfs;
    const shown = `scripts/${path}`;
    const created: string[] = [];
    const report = (changed: boolean, message?: string) => {
      if (emit) for (const p of created) this.events.emit({ type: "file_created", host: host.ip, path: p });
      return { changed, message };
    };
    try {
      let dir = home;
      for (const seg of ["scripts", ...path.split("/").slice(0, -1)]) {
        dir += `/${seg}`;
        const kind = vfs.stat(dir, cred)?.kind;
        if (kind === undefined) {
          vfs.mkdir(dir, { cred, mode: 0o755 });
          created.push(dir);
        } else if (kind !== "dir") throw new VfsError("ENOTDIR", dir);
      }
      const abs = `${home}/scripts/${path}`;
      const existed = vfs.stat(abs, cred) !== null;
      vfs.write(abs, content, { cred, mode: 0o644 });
      if (emit) {
        report(true);
        this.events.emit({ type: existed ? "file_modified" : "file_created", host: host.ip, path: abs });
      }
      return { changed: true };
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      return report(created.length > 0, `(CyberLab) impossible de copier ${shown} dans ta machine : ${vfsMessage(e.code)}`);
    }
  }

  // --- Phase de correction ---

  /** Raison pour laquelle la phase de correction est fermée, sinon `null`. */
  private fixClosed(): string | null {
    if (!this.def.correction) return FIX_REFUSED.noCorrection;
    if (this.phase() === "attack") return FIX_REFUSED.notCaptured;
    return null;
  }

  /**
   * Action de correction : refusée sans effet ni journal pendant un script (`journaled`), sans correction
   * ou avant la capture. Les abonnés sont prévenus quand l'action est journalisée (aucun événement ne
   * l'accompagne). `merged` : le journal a été modifié sur place (modification fusionnée, voir `editFix`).
   */
  private fixAction<T>(
    perform: () => { result: T; action: PlayerAction | null; merged?: boolean },
    refused: (message: string) => T,
  ): T {
    let logged = false;
    const result = this.journaled(
      () => {
        const closed = this.fixClosed();
        if (closed !== null) return { result: refused(closed), action: null };
        const r = perform();
        logged = (r.action !== null || r.merged === true) && this.depth === 1;
        return r;
      },
      () => refused(FIX_REFUSED.scriptRunning),
    );
    if (logged) this.notify();
    return result;
  }

  private originalContent(host: string, path: string): string {
    this.originals ??= new Map(fixOriginals(this.def).map((f) => [fixKey(f.host, f.path), f.content]));
    return this.originals.get(fixKey(host, path)) ?? "";
  }

  /** Fichiers corrigeables de la mission, avec leur contenu actuel (vide sans phase de correction). */
  fixFiles(): FixFileState[] {
    return (this.def.correction?.files ?? []).map((f) => {
      const edit = this.edits.get(fixKey(f.host, f.path));
      return { ...f, content: edit ? edit.content : this.originalContent(f.host, f.path), edited: edit !== undefined };
    });
  }

  /** Dernière version de chaque fichier modifié. */
  fixEdits(): FixEdit[] {
    return [...this.edits.values()];
  }

  /**
   * Nouveau contenu d'un fichier corrigeable (journalisé `fix-edit`). Refusé : fichier hors de
   * `correction.files`, plus de 100 000 octets, journal des corrections plein. Sans changement : accepté,
   * rien n'est journalisé. Une modification d'un fichier déjà modifié depuis la dernière vérification
   * remplace l'action précédente sur place (seule la dernière version compte pour la vérification suivante) :
   * une longue séance d'édition ne remplit pas le journal. Si elle ramène le fichier à son contenu d'avant
   * cette action, l'action disparaît du journal.
   */
  editFix(host: string, path: string, content: string): FixActionResult {
    return this.fixAction<FixActionResult>(
      () => {
        const refuse = (message: string) => ({ result: { ok: false as const, message }, action: null });
        if (!this.def.correction!.files.some((f) => f.host === host && f.path === path)) return refuse(FIX_REFUSED.notEditable);
        if (utf8Bytes(content) > MAX_FIX_CONTENT_BYTES) return refuse(FIX_REFUSED.tooLarge);
        const key = fixKey(host, path);
        const current = this.edits.get(key)?.content ?? this.originalContent(host, path);
        if (content === current) return { result: { ok: true }, action: null };
        const action: FixEditAction = { type: "fix-edit", host, path, content };
        const size = fileWriteBytes(action);
        // Fusion : seulement pour une modification du joueur (journalisée), pas pour une étape interne.
        const pending = this.depth === 1 ? this.pendingEdits.get(key) : undefined;
        if (pending) {
          const merged = this.mergeEdit(key, pending, action, size);
          return { result: merged, action: null, merged: merged.ok };
        }
        if (this.fixChars + size > MAX_RUN_FIX_CHARS) return refuse(FIX_REFUSED.logFull);
        this.fixChars += size;
        if (this.depth === 1) this.pendingEdits.set(key, { action, before: this.edits.get(key)?.content ?? null });
        this.edits.set(key, { host, path, content });
        return { result: { ok: true }, action };
      },
      (message) => ({ ok: false, message }),
    );
  }

  /** Remplace (ou retire, retour au contenu d'avant) l'action `fix-edit` en attente d'un fichier. */
  private mergeEdit(key: string, pending: { action: FixEditAction; before: string | null }, action: FixEditAction, size: number): FixActionResult {
    const back = action.content === (pending.before ?? this.originalContent(action.host, action.path));
    const chars = this.fixChars - JSON.stringify(pending.action).length + (back ? 0 : size);
    if (chars > MAX_RUN_FIX_CHARS) return { ok: false, message: FIX_REFUSED.logFull };
    this.fixChars = chars;
    const i = this.log.indexOf(pending.action);
    if (back) {
      this.log.splice(i, 1);
      this.pendingEdits.delete(key);
      // Même état que le rejeu du journal sans cette action.
      if (pending.before === null) this.edits.delete(key);
      else this.edits.set(key, { host: action.host, path: action.path, content: pending.before });
    } else {
      this.log[i] = action;
      pending.action = action;
      this.edits.set(key, { host: action.host, path: action.path, content: action.content });
    }
    return { ok: true };
  }

  /**
   * Vérifie la correction actuelle (journalisé `fix-check`, rejoué par le serveur) : `checkFix` sur un
   * monde neuf. Une correction validée l'est pour toute la partie (phase `fixed`) ; les renforcements
   * comptés sont le meilleur nombre obtenu par une vérification validée. Refusée (rapport vide avec
   * `refused`) sans correction, avant la capture ou pendant un script.
   */
  checkFix(): FixReport {
    return this.fixAction<FixReport>(
      () => {
        const edits = this.fixEdits();
        const key = JSON.stringify(edits);
        // Rapport déterministe : sans modification depuis la dernière vérification, il est réutilisé.
        const report =
          this.lastReport !== null && key === this.lastCheckedEdits
            ? this.lastReport
            : runFixCheck(this.def, edits, { shouldStop: this.shouldStop });
        this.lastReport = report;
        this.lastCheckedEdits = key;
        // Les modifications suivantes ne remplacent plus celles que cette vérification a prises en compte.
        if (this.depth === 1) this.pendingEdits.clear();
        if (report.validated) {
          this.fix.validated = true;
          this.fix.hardening = Math.max(this.fix.hardening, report.hardening.filter((r) => r.passed).length);
        }
        return { result: report, action: { type: "fix-check" } };
      },
      (refused) => ({ validated: false, attacks: [], functional: [], hardening: [], refused }),
    );
  }

  /**
   * Affiche le correctif de référence (journalisé `fix-reveal` la première fois). Avant la validation,
   * le bonus de correction sera divisé par deux.
   */
  revealFix(): { ok: true; reference: FixEdit[] } | { ok: false; message: string } {
    return this.fixAction<{ ok: true; reference: FixEdit[] } | { ok: false; message: string }>(
      () => {
        const reference = this.def.correction!.reference.map((r) => ({ ...r }));
        if (this.fix.revealed) return { result: { ok: true, reference }, action: null };
        this.fix.revealed = true;
        this.fix.revealedBeforeValidation = !this.fix.validated;
        return { result: { ok: true, reference }, action: { type: "fix-reveal" } };
      },
      (message) => ({ ok: false, message }),
    );
  }

  fixState(): FixState {
    return { ...this.fix, lastReport: this.lastReport };
  }

  /** Prévient `fn` à chaque événement du monde, à la fin de chaque script et à chaque action de correction journalisée. */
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
