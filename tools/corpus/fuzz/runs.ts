import type { SavedAction } from "@/engine/game/runActions";
import { getMission } from "@/missions";
import { Recorder, type CorpusFile } from "../record";
import { randomAction } from "./actions";
import { apacheConfig, configuredSiteLine } from "./apache";
import { anySyntaxLine } from "./lines/syntax";
import type { Random } from "./random";
import { trialMission } from "./world";

/** Partie jouée par le moteur TypeScript, à comparer. */
export type FuzzRun = Pick<CorpusFile, "name" | "steps" | "final"> & {
  startedAtMs: number;
  /** `false` : le monde de « Premier contact » ; `true` : le monde d'essai (`world.ts`). */
  trialWorld: boolean;
  /** Configuration d'Apache qui remplace celle du monde d'essai. */
  apacheConfig: string | null;
};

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
];

/** Débuts de partie : aujourd'hui, années bissextiles, bornes, an 1, après 2038. */
const startDate = (random: Random) =>
  random.pick([1796736720000, 951782398750, 4102444799000, 0, -62135596800000 + random.int(1e9), 1796736720000 + random.int(2 ** 31)]);

/** Un caractère coupé en deux : impossible à représenter dans une chaîne Rust (`DIVERGENCES.md`). */
const hasLoneSurrogate = (run: FuzzRun) => /\\ud[89a-f]/i.test(JSON.stringify(run));

/** Joue une partie tirée au sort ; `null` si sa sortie contient un caractère coupé. */
export function randomRun(random: Random, name: string): FuzzRun | null {
  const { trialWorld, apacheConfig, actions } = random.weighted(PLANS).plan(random);
  const startedAtMs = startDate(random);
  const mission = trialWorld ? trialMission(apacheConfig) : getMission("initiation")!;
  const recorder = new Recorder(mission, new Date(startedAtMs).toISOString());
  const steps = actions.map((action) => recorder.step(action));
  const run = { name, startedAtMs, trialWorld, apacheConfig, steps, final: recorder.final() };
  return hasLoneSurrogate(run) ? null : run;
}
