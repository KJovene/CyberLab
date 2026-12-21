import type { SavedAction } from "@/engine/game/runActions";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import { getMission } from "@/missions";
import { Recorder, type CorpusFile } from "../record";
import { TRIAL_MISSION } from "../trial/mission";
import { randomOperations } from "../vfs/random";
import { recordFileSuite, type FileSuiteFile } from "../vfs/record";
import { randomAction } from "./actions";
import { apacheConfig, configuredSiteLine } from "./apache";
import { shellLine } from "./lines/shell";
import { anySyntaxLine } from "./lines/syntax";
import type { Random } from "./random";
import { trialActions } from "./trial";
import { trialMission } from "./world";

/**
 * Sortes de parties que `examples/fuzz.rs` ne sait pas encore lire, tirées seulement avec `--with` : `essai`, le monde
 * de `backend/corpus/monde-essai.json` ; `fichiers`, des opérations sur un disque.
 */
export const EXTRA_KINDS = ["essai", "fichiers"] as const;
export type ExtraKind = (typeof EXTRA_KINDS)[number];

/** Partie jouée par le moteur TypeScript, à comparer. */
export type FuzzRun = Pick<CorpusFile, "name" | "steps" | "final"> & {
  startedAtMs: number;
  /** `false` : le monde de « Premier contact » ; `true` : le monde d'essai de l'étape 1 (`world.ts`). */
  trialWorld: boolean;
  /** Configuration d'Apache qui remplace celle du monde d'essai. */
  apacheConfig: string | null;
};

/** Partie dans le monde d'essai de l'étape 2. */
export type TrialRun = Pick<CorpusFile, "name" | "steps" | "final"> & { kind: "essai"; startedAtMs: number };
/** Opérations sur un disque neuf, au format de `backend/corpus/etape-2-fichiers/`. */
export type FilesRun = FileSuiteFile & { kind: "fichiers" };
export type AnyRun = FuzzRun | TrialRun | FilesRun;

type RunPlan = { trialWorld: boolean; apacheConfig: string | null; actions: SavedAction[] };

const cmd = (line: string): SavedAction => ({ type: "cmd", line });

/** Sortes de parties et leur fréquence. */
const PLANS: readonly { weight: number; plan: (random: Random) => RunPlan }[] = [
  {
    // Commandes et syntaxe portées, dans l'un ou l'autre monde.
    weight: 6,
    plan: (random) => ({ trialWorld: !random.oneIn(3), apacheConfig: null, actions: random.list(1, 12, () => randomAction(random)) }),
  },
  {
    // Un site dont la configuration est tirée au sort.
    weight: 3,
    plan: (random) => ({
      trialWorld: true,
      apacheConfig: apacheConfig(random),
      actions: random.list(1, 12, () => cmd(configuredSiteLine(random))),
    }),
  },
  {
    // Toute la syntaxe de bash : une seule ligne, que le moteur Rust peut encore refuser.
    weight: 3,
    plan: (random) => ({ trialWorld: true, apacheConfig: null, actions: [cmd(anySyntaxLine(random))] }),
  },
  {
    // Lignes bien formées avec les commandes de l'étape 2. La première refusée arrête la partie : elles sont courtes.
    weight: 4,
    plan: (random) => ({ trialWorld: true, apacheConfig: null, actions: random.list(1, 6, () => cmd(shellLine(random))) }),
  },
];

/** Débuts de partie : aujourd'hui, années bissextiles, bornes, an 1, après 2038. */
const startDate = (random: Random) =>
  random.pick([1796736720000, 951782398750, 4102444799000, 0, -62135596800000 + random.int(1e9), 1796736720000 + random.int(2 ** 31)]);

/** Un caractère coupé en deux : impossible à représenter dans une chaîne Rust (`DIVERGENCES.md`). */
const hasLoneSurrogate = (run: AnyRun) => /\\ud[89a-f]/i.test(JSON.stringify(run));

function play(mission: MissionDefinition, startedAtMs: number, actions: SavedAction[]): Pick<CorpusFile, "steps" | "final"> {
  const recorder = new Recorder(mission, new Date(startedAtMs).toISOString());
  const steps = actions.map((action) => recorder.step(action));
  return { steps, final: recorder.final() };
}

function commonRun(random: Random, name: string): FuzzRun {
  const { trialWorld, apacheConfig, actions } = random.weighted(PLANS).plan(random);
  const startedAtMs = startDate(random);
  const mission = trialWorld ? trialMission(apacheConfig) : getMission("initiation")!;
  return { name, startedAtMs, trialWorld, apacheConfig, ...play(mission, startedAtMs, actions) };
}

function extraRun(random: Random, name: string, kind: ExtraKind): TrialRun | FilesRun {
  if (kind === "fichiers") return { kind, ...recordFileSuite({ name, operations: randomOperations(random) }, startDate(random)) };
  const actions = trialActions(random);
  const startedAtMs = startDate(random);
  return { kind, name, startedAtMs, ...play(TRIAL_MISSION, startedAtMs, actions) };
}

/**
 * Joue une partie tirée au sort ; `null` si sa sortie contient un caractère coupé. `extra` : sortes ajoutées, une
 * partie sur deux.
 */
export function randomRun(random: Random, name: string, extra: readonly ExtraKind[] = []): AnyRun | null {
  const run = extra.length > 0 && random.oneIn(2) ? extraRun(random, name, random.pick(extra)) : commonRun(random, name);
  return hasLoneSurrogate(run) ? null : run;
}
