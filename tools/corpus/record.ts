/**
 * Corpus de référence de la refonte : le moteur TypeScript joue chaque scénario et enregistre ses résultats
 * exacts, que le moteur Rust doit reproduire (natif et WebAssembly).
 *
 *   npm run corpus         régénère les dossiers `etape-*` de `backend/corpus/`
 *   npm run corpus:check   échoue si un fichier n'est pas à jour
 *   npm run --silent corpus -- --state NOM [--steps N]
 *   npm run --silent corpus -- --state parties.jsonl --run 12 [--steps N]
 *                          n'écrit aucun fichier : affiche les disques à la fin d'un scénario de l'étape 2 ou d'une
 *                          partie « essai » gardée par `corpus:fuzz -- --keep`, ou après ses N premières étapes
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { GameEvent } from "@/engine/events/eventLog";
import { MissionRun, type FileWriteResult } from "@/engine/game/missionRun";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import { asRunAction, type SavedAction } from "@/engine/game/runActions";
import { mergeCapturedRun, progressXp } from "@/engine/game/scoring";
import type { ExecOutput } from "@/engine/shell/session";
import { getMission } from "@/missions";
import { shortList, shortOutput } from "./compact";
import type { Scenario } from "./scenario";
import { SCENARIOS } from "./scenarios";
import { STAGE2_SCENARIOS } from "./stage2";
import { TRIAL_MISSION } from "./trial/mission";
import { diskHashes, diskText, serializeHost, worldState } from "./trial/state";
import { recordFileSuite, serializeFileSuite } from "./vfs/record";
import { FILE_SUITES } from "./vfs/suites";

export type HintOutput = { objectiveLabel: string; level: number; text: string } | null;

export type CorpusStep = {
  action: SavedAction;
  /** `null` : action sans sortie (type inconnu), ou indice refusé. */
  output: ExecOutput | HintOutput | FileWriteResult;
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
    /** Mission d'essai seulement : empreinte du disque de chaque machine, par adresse. */
    disks?: Record<string, string>;
  };
};

/** Date de début des scénarios qui n'en imposent pas. */
const DEFAULT_STARTED_AT = "2026-12-08T13:32:00.000Z";

/** Partie en cours d'enregistrement : joue les actions une à une par l'interface publique de `MissionRun`. */
export class Recorder {
  private readonly startedAt: Date;
  run: MissionRun;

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
      case "interrupt":
        return this.run.interrupt();
      case "file-write":
        return this.run.writeFile(known.path, known.content);
      default:
        throw new Error(`Action « ${known.type} » : pas portée à cette étape, elle n'a pas sa place dans ce corpus.`);
    }
  }

  /**
   * Action de type inconnu, ou mal formée : seule une sauvegarde relue peut en contenir. La partie est donc
   * restaurée depuis son journal suivi de cette action, comme à la réouverture d'une mission. Même au milieu d'un
   * mot de passe ou après une ligne arrêtée, elle doit retrouver le même monde et la même invite.
   */
  private insertForeign(action: SavedAction): null {
    const before = worldState(this.run);
    this.run = this.replay([...this.run.actions(), action]);
    if (worldState(this.run) !== before) throw new Error("La partie restaurée diffère de la partie jouée.");
    return null;
  }

  /** La même partie, rejouée d'un coup depuis un journal. */
  replay(actions: readonly SavedAction[]): MissionRun {
    return MissionRun.restore(this.def, actions, { startedAt: this.startedAt });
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
      ...(def === TRIAL_MISSION ? { disks: diskHashes(run) } : {}),
    };
  }
}

function missionOf(id: string): MissionDefinition {
  const mission = id === TRIAL_MISSION.id ? TRIAL_MISSION : getMission(id);
  if (!mission) throw new Error(`Mission inconnue : ${id}`);
  return mission;
}

/** Joue un scénario ; `recorder` donne la partie telle qu'elle est à la fin. */
export function playScenario(scenario: Scenario): { recorder: Recorder; file: CorpusFile } {
  const startedAt = scenario.startedAt ?? DEFAULT_STARTED_AT;
  const recorder = new Recorder(missionOf(scenario.mission), startedAt);
  const steps = scenario.actions.map((action) => recorder.step(action));
  return { recorder, file: { version: 1, name: scenario.name, mission: scenario.mission, startedAt, steps, final: recorder.final() } };
}

export const recordScenario = (scenario: Scenario): CorpusFile => playScenario(scenario).file;

/** JSON d'une partie ; les très gros résultats y sont en forme courte (`compact.ts`). */
export function serializeCorpusFile(file: CorpusFile): string {
  const steps = file.steps.map((step) => ({ ...step, output: shortOutput(step.output), events: shortList(step.events) }));
  return `${JSON.stringify({ ...file, steps }, null, 2)}\n`;
}

/** Les machines du monde d'essai, prêtes à jouer, au début d'une partie. */
function preparedHosts(): Map<string, string> {
  const { hosts } = new Recorder(TRIAL_MISSION, DEFAULT_STARTED_AT).run.session.world;
  return new Map(hosts.map((host) => [`${host.hostname.split(".")[0]}.json`, serializeHost(host)]));
}

const scenarioFiles = (scenarios: readonly Scenario[]) => () => new Map(scenarios.map((s) => [`${s.name}.json`, serializeCorpusFile(recordScenario(s))]));

/** Dossiers du corpus, et leur contenu attendu : nom de fichier → JSON. */
export const PARTS: readonly { folder: string; files: () => Map<string, string> }[] = [
  { folder: "etape-1", files: scenarioFiles(SCENARIOS) },
  { folder: "etape-2", files: scenarioFiles(STAGE2_SCENARIOS) },
  { folder: "etape-2-fichiers", files: () => new Map(FILE_SUITES.map((s) => [`${s.name}.json`, serializeFileSuite(recordFileSuite(s))])) },
  { folder: "etape-2-monde", files: preparedHosts },
];

export const corpusFolder = (folder: string) => fileURLToPath(new URL(`../../backend/corpus/${folder}`, import.meta.url));

function existingFiles(directory: string): string[] {
  return existsSync(directory) ? readdirSync(directory).filter((f) => f.endsWith(".json")) : [];
}

/** Écarts entre les dossiers et les scénarios (vide : à jour). */
export function checkCorpus(): string[] {
  return PARTS.flatMap(({ folder, files }) => {
    const directory = corpusFolder(folder);
    const expected = files();
    const existing = new Set(existingFiles(directory));
    return [
      ...[...expected].flatMap(([name, json]) => {
        if (!existing.has(name)) return [`${folder}/${name} : absent`];
        return readFileSync(path.join(directory, name), "utf8") === json ? [] : [`${folder}/${name} : pas à jour`];
      }),
      ...[...existing].filter((name) => !expected.has(name)).map((name) => `${folder}/${name} : sans scénario`),
    ];
  });
}

/** Réécrit les dossiers (les fichiers sans scénario sont retirés). */
export function writeCorpus(): void {
  for (const { folder, files } of PARTS) {
    const directory = corpusFolder(folder);
    mkdirSync(directory, { recursive: true });
    const expected = files();
    for (const name of existingFiles(directory)) if (!expected.has(name)) rmSync(path.join(directory, name));
    for (const [name, json] of expected) writeFileSync(path.join(directory, name), json);
    console.log(`${expected.size} fichiers enregistrés dans ${directory}`);
  }
}

/** Partie « essai » d'un fichier gardé par `npm run corpus:fuzz -- --keep` : `number` est celui de « partie N ». */
function keptRun(file: string, number: string | undefined): Scenario {
  if (number === undefined) throw new Error("--state attend aussi --run N avec un fichier de parties.");
  const name = `partie ${number}`;
  const line = readFileSync(file, "utf8").split("\n").find((l) => l.includes(`"name":"${name}"`));
  if (line === undefined) throw new Error(`« ${name} » n'est pas dans ${file}.`);
  const run = JSON.parse(line) as { kind?: string; startedAtMs: number; steps: CorpusStep[] };
  if (run.kind !== TRIAL_MISSION.id) throw new Error(`« ${name} » n'est pas une partie « essai » : ses disques ne sont pas comparés.`);
  const actions = run.steps.map((step) => step.action);
  return { name, covers: "", mission: TRIAL_MISSION.id, startedAt: new Date(run.startedAtMs).toISOString(), actions };
}

function stage2Scenario(name: string): Scenario {
  const scenario = STAGE2_SCENARIOS.find((s) => s.name === name);
  if (!scenario) throw new Error(`Aucun scénario de l'étape 2 ne s'appelle « ${name} ».`);
  return scenario;
}

/**
 * Disques à la fin d'un scénario (son nom) ou d'une partie gardée (un fichier `.jsonl` et `run`), ou après ses `steps`
 * premières étapes : le texte haché par `final.disks`, après un titre par machine.
 */
export function stateText(source: string, options: { run?: string; steps?: string } = {}): string {
  const { run, steps } = options;
  if (steps !== undefined && !/^\d+$/.test(steps)) throw new Error(`--steps attend un nombre entier : ${steps}`);
  const scenario = source.endsWith(".jsonl") ? keptRun(source, run) : stage2Scenario(source);
  const actions = steps === undefined ? scenario.actions : scenario.actions.slice(0, Number(steps));
  const { hosts } = playScenario({ ...scenario, actions }).recorder.run.session.world;
  return hosts.map((host) => `# ${host.ip}\n${diskText(host.vfs)}`).join("");
}

function main(args: string[]): void {
  const { values } = parseArgs({ args, options: { check: { type: "boolean" }, state: { type: "string" }, run: { type: "string" }, steps: { type: "string" } } });
  if (values.state !== undefined) {
    process.stdout.write(stateText(values.state, values));
    return;
  }
  if (!values.check) return writeCorpus();
  const problems = checkCorpus();
  for (const p of problems) console.error(p);
  if (problems.length > 0) {
    console.error("Corpus pas à jour : lance « npm run corpus ».");
    process.exitCode = 1;
  } else console.log(`Corpus à jour (${SCENARIOS.length + STAGE2_SCENARIOS.length} scénarios, ${FILE_SUITES.length} suites de fichiers).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
