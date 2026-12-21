/**
 * Vérifie que le moteur Rust est compilé avant de lancer Vite, le typage ou les tests : ses fichiers ne sont pas
 * dans git. `--testing` : vérifie aussi le module d'essai, utilisé par les tests.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const builds = [{ folder: "wasm", command: "../backend/scripts/build-wasm.sh" }];
if (process.argv.includes("--testing")) {
  builds.push({ folder: "wasm-testing", command: "../backend/scripts/build-wasm.sh --testing" });
}

const isBuilt = ({ folder }) =>
  ["engine.js", "engine.d.ts", "engine_bg.wasm"].every((file) =>
    existsSync(fileURLToPath(new URL(`../src/infrastructure/${folder}/${file}`, import.meta.url))),
  );

const missing = builds.filter((build) => !isBuilt(build));
if (missing.length > 0) {
  console.error(
    [
      "",
      "Le moteur de jeu n'est pas compilé : il manque " + missing.map((build) => `src/infrastructure/${build.folder}/`).join(" et ") + ".",
      "Depuis le dossier frontend/, lance (Rust et Node requis, environ une minute la première fois) :",
      "",
      ...missing.map((build) => `  ${build.command}`),
      "",
    ].join("\n"),
  );
  process.exit(1);
}
