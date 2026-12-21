/**
 * Corpus de référence de la refonte : le moteur TypeScript joue chaque scénario et enregistre ses résultats
 * exacts, que le moteur Rust doit reproduire (natif et WebAssembly).
 *
 *   npm run corpus         régénère `backend/corpus/etape-1/`
 *   npm run corpus:check   échoue si un fichier n'est pas à jour
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { GameEvent } from "@/engine/events/eventLog";
import { MissionRun } from "@/engine/game/missionRun";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import { asRunAction, type SavedAction } from "@/engine/game/runActions";
import { mergeCapturedRun, progressXp } from "@/engine/game/scoring";
import type { ExecOutput } from "@/engine/shell/session";
import { getMission } from "@/missions";
import type { Scenario } from "./scenario";
import { SCENARIOS } from "./scenarios";

export type HintOutput = { objectiveLabel: string; level: number; text: string } | null;

export type CorpusStep = {
  action: SavedAction;
  /** `null` : action sans sortie (type inconnu), ou indice refusé. */
  output: ExecOutput | HintOutput;
  /** Invite après l'action. */
  prompt: string;
  /** Événements ajoutés au journal par l'action, dans l'ordre. */
  events: GameEvent[];
};

export type CorpusFile = {
  version: 1;
  name: string;
  mission: string;
  /** ISO 8601. */
  startedAt: string;
  steps: CorpusStep[];
  final: {
    done: number;
    total: number;
    captured: boolean;
    hintsUsed: number;
    paths: string[];
    objectives: { id: string; done: boolean; current: boolean }[];
    /** XP de cette partie seule, sans progression antérieure ; 0 si le flag n'est pas validé. */
    xp: number;
    /** Journal à sauvegarder (sans les lignes vides ni les indices refusés). */
    actions: SavedAction[];
  };
};

export const CORPUS_DIR = fileURLToPath(new URL("../../backend/corpus/etape-1", import.meta.url));

/** Date de début des scénarios qui n'en imposent pas. */
const DEFAULT_STARTED_AT = "2026-12-08T13:32:00.000Z";

/** Partie en cours d'enregistrement : joue les actions une à une par l'interface publique de `MissionRun`. */
export class Recorder {
  private readonly startedAt: Date;
  private run: MissionRun;

  constructor(
    private readonly def: MissionDefinition,
    startedAt: string,
  ) {
    this.startedAt = new Date(startedAt);
    this.run = MissionRun.create(def, { startedAt: this.startedAt });
  }

  step(action: SavedAction): CorpusStep {
    const before = this.run.events.all().length;
    const output = this.play(action);
    return { action, output, prompt: this.run.session.prompt(), events: this.run.events.all().slice(before) };
  }

  private play(action: SavedAction): CorpusStep["output"] {
    const known = asRunAction(action);
    if (known === null) return this.insertForeign(action);
    switch (known.type) {
      case "cmd":
        return this.run.execute(known.line);
      case "hint":
        return this.run.requestHint();
      default:
        throw new Error(`Action « ${known.type} » : pas portée à cette étape, elle n'a pas sa place dans ce corpus.`);
    }
  }

  /**
   * Action de type inconnu, ou mal formée : seule une sauvegarde relue peut en contenir. La partie est donc
   * restaurée depuis son journal suivi de cette action, comme à la réouverture d'une mission.
   */
  private insertForeign(action: SavedAction): null {
    const events = this.run.events.all().length;
    this.run = MissionRun.restore(this.def, [...this.run.actions(), action], { startedAt: this.startedAt });
    if (this.run.events.all().length !== events) throw new Error("La partie restaurée diffère de la partie jouée.");
    return null;
  }

  final(): CorpusFile["final"] {
    const { run, def } = this;
    const { done, total, captured } = run.progress();
    const hintsUsed = run.hintsUsed();
    const paths = run.pathsAchieved();
    return {
      done,
      total,
      captured,
      hintsUsed,
      paths,
      objectives: run.objectives().map((o) => ({ id: o.id, done: o.done, current: o.current })),
      xp: captured ? progressXp(def, mergeCapturedRun(def.xp, null, { hintsUsed, paths, fix: run.fixState() })) : 0,
      actions: [...run.actions()],
    };
  }
}

export function recordScenario(scenario: Scenario): CorpusFile {
  const def = getMission(scenario.mission);
  if (!def) throw new Error(`Mission inconnue : ${scenario.mission}`);
  const startedAt = scenario.startedAt ?? DEFAULT_STARTED_AT;
  const recorder = new Recorder(def, startedAt);
  const steps = scenario.actions.map((a) => recorder.step(a));
  return { version: 1, name: scenario.name, mission: scenario.mission, startedAt, steps, final: recorder.final() };
}

export function serializeCorpusFile(file: CorpusFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Contenu attendu du dossier du corpus : nom de fichier → JSON. */
function expectedFiles(): Map<string, string> {
  return new Map(SCENARIOS.map((s) => [`${s.name}.json`, serializeCorpusFile(recordScenario(s))]));
}

function existingFiles(): string[] {
  return readdirSync(CORPUS_DIR).filter((f) => f.endsWith(".json"));
}

/** Écarts entre le dossier et les scénarios (vide : à jour). */
export function checkCorpus(): string[] {
  const expected = expectedFiles();
  const existing = new Set(existingFiles());
  return [
    ...[...expected].flatMap(([name, json]) => {
      if (!existing.has(name)) return [`${name} : absent`];
      return readFileSync(path.join(CORPUS_DIR, name), "utf8") === json ? [] : [`${name} : pas à jour`];
    }),
    ...[...existing].filter((name) => !expected.has(name)).map((name) => `${name} : sans scénario`),
  ];
}

/** Réécrit le dossier (les fichiers sans scénario sont retirés) ; renvoie le nombre de fichiers. */
export function writeCorpus(): number {
  mkdirSync(CORPUS_DIR, { recursive: true });
  const expected = expectedFiles();
  for (const name of existingFiles()) if (!expected.has(name)) rmSync(path.join(CORPUS_DIR, name));
  for (const [name, json] of expected) writeFileSync(path.join(CORPUS_DIR, name), json);
  return expected.size;
}

function main(args: string[]): void {
  if (!args.includes("--check")) {
    console.log(`${writeCorpus()} scénarios enregistrés dans ${CORPUS_DIR}`);
    return;
  }
  const problems = checkCorpus();
  for (const p of problems) console.error(p);
  if (problems.length > 0) {
    console.error("Corpus pas à jour : lance « npm run corpus ».");
    process.exitCode = 1;
  } else console.log(`Corpus à jour (${SCENARIOS.length} scénarios).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
