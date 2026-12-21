/**
 * Construit et sert l'application actuelle depuis une copie temporaire de la dernière version commitée, supprimée à
 * l'arrêt. Jamais depuis ce dossier : une nouvelle construction remplacerait `.next/`, dont dépend un serveur déjà lancé.
 * Le port, la base et les adresses viennent de l'environnement (`playwright.config.ts`).
 */
import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const copy = mkdtempSync(path.join(realpathSync(tmpdir()), "cyberlab-actuelle-"));
/** @type {import("node:child_process").ChildProcess | null} */
let running = null;
let isStopping = false;

/** @param {string} cwd @param {string} command @param {string[]} parameters @returns {Promise<number | null>} */
const run = (cwd, command, ...parameters) =>
  new Promise((resolve, reject) => {
    running = spawn(command, parameters, { cwd, stdio: "inherit" });
    running.on("error", reject);
    running.on("exit", resolve);
  });

for (const signal of /** @type {const} */ (["SIGTERM", "SIGINT"])) {
  process.on(signal, () => {
    isStopping = true;
    running?.kill(signal);
  });
}

// Copie sans recopier les données quand le disque le permet (APFS, Btrfs…).
const cloneOption = process.platform === "darwin" ? "-Rc" : "-R";
const steps = [
  () => run(root, "git", "worktree", "add", "--quiet", "--detach", copy, "HEAD"),
  () => run(root, "cp", cloneOption, path.join(root, "node_modules"), path.join(copy, "node_modules")),
  () => run(copy, "npm", "run", "build"),
  () => run(copy, "npm", "start"),
];
let hasFailed = false;
try {
  for (const step of steps) {
    if (isStopping || hasFailed) break;
    hasFailed = (await step()) !== 0;
  }
} finally {
  await run(root, "git", "worktree", "remove", "--force", copy);
}
process.exitCode = hasFailed && !isStopping ? 1 : 0;
