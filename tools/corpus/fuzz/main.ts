/**
 * Comparaison aléatoire des deux moteurs : le moteur TypeScript joue des parties tirées au sort, le moteur Rust
 * les rejoue (`backend/crates/missions/examples/fuzz.rs`) et montre les différences.
 *
 *   npm run corpus:fuzz -- [--seed 1] [--runs 5000] [--keep parties.jsonl] [--with essai,fichiers] [--record-only]
 *
 * `--with` choisit les sortes de parties de l'étape 2 (`EXTRA_KINDS`) : toutes par défaut, aucune avec `--with ""`.
 * `--record-only` joue les parties sans les comparer.
 */
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Random } from "./random";
import { EXTRA_KINDS, randomRun, type ExtraKind } from "./runs";
import { WORLD } from "./world";

const BACKEND = fileURLToPath(new URL("../../../backend", import.meta.url));

function positiveInteger(name: string, text: string): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1) throw new Error(`--${name} attend un entier positif : ${text}`);
  return value;
}

function extraKinds(text: string): ExtraKind[] {
  return text.split(",").filter(Boolean).map((name) => {
    const kind = EXTRA_KINDS.find((k) => k === name);
    if (kind === undefined) throw new Error(`--with attend ${EXTRA_KINDS.join(" ou ")} : ${name}`);
    return kind;
  });
}

/** Écrit le monde d'essai de l'étape 1, puis une partie par ligne ; renvoie le nombre de parties écartées. */
function writeRuns(file: string, seed: number, runs: number, extra: readonly ExtraKind[]): number {
  const random = new Random(seed);
  const output = openSync(file, "w");
  let skipped = 0;
  try {
    writeSync(output, `${JSON.stringify(WORLD)}\n`);
    for (let k = 1; k <= runs; k++) {
      const run = randomRun(random, `partie ${k}`, extra);
      if (run === null) skipped++;
      else writeSync(output, `${JSON.stringify(run)}\n`);
    }
  } finally {
    closeSync(output);
  }
  return skipped;
}

function main(): void {
  const { values } = parseArgs({
    options: {
      seed: { type: "string", default: "1" },
      runs: { type: "string", default: "5000" },
      keep: { type: "string" },
      with: { type: "string", default: EXTRA_KINDS.join(",") },
      "record-only": { type: "boolean", default: false },
    },
  });
  const seed = positiveInteger("seed", values.seed);
  const runs = positiveInteger("runs", values.runs);
  const directory = mkdtempSync(path.join(tmpdir(), "cyberlab-fuzz-"));
  const file = values.keep === undefined ? path.join(directory, "parties.jsonl") : path.resolve(values.keep);
  try {
    const skipped = writeRuns(file, seed, runs, extraKinds(values.with));
    console.log(`Graine ${seed} : ${runs} parties jouées par le moteur TypeScript, ${skipped} écartée(s).`);
    if (values["record-only"]) return;
    const cargo = ["run", "--quiet", "--package", "cyberlab-missions", "--example", "fuzz", "--", file];
    const { status, error } = spawnSync("cargo", cargo, { cwd: BACKEND, stdio: "inherit" });
    if (error) throw error;
    process.exitCode = status ?? 1;
  } finally {
    rmSync(directory, { recursive: true });
  }
}

main();
