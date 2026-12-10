// Copie vers public/pyodide/<version>/ les fichiers de Pyodide nécessaires à une installation
// « bibliothèque standard seulement » (aucun paquet tiers, aucun CDN). Lancé par postinstall, predev
// et prebuild. Le chemin versionné (src/runtime/pyodide-path.ts) est servi avec un cache d'un an ;
// les autres entrées de public/pyodide/ (anciennes versions, ancienne copie à plat) sont supprimées.
// Échoue (code 1, rien n'est copié) si la version installée diffère de PYODIDE_VERSION : le client
// chercherait Pyodide sous un chemin vide. `npm run build` et le build Docker s'arrêtent alors.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FILES = [
  "pyodide.mjs", // chargeur (importé par le worker)
  "pyodide.asm.mjs", // module Emscripten
  "pyodide.asm.wasm", // interpréteur CPython
  "python_stdlib.zip", // bibliothèque standard
  "pyodide-lock.json", // lu au démarrage par loadPyodide
];

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
const { version } = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));

const constantFile = "src/runtime/pyodide-path.ts";
const expected = /export const PYODIDE_VERSION = "([^"]+)"/.exec(readFileSync(join(root, constantFile), "utf8"))?.[1];
if (expected !== version) {
  console.error(
    expected === undefined
      ? `[copy-pyodide] PYODIDE_VERSION est introuvable dans ${constantFile} : impossible de vérifier la version de Pyodide.`
      : `[copy-pyodide] Version de Pyodide incohérente : le paquet installé est en ${version}, ` +
          `mais PYODIDE_VERSION vaut "${expected}" dans ${constantFile}. ` +
          `Mets la constante à "${version}" (ou réinstalle pyodide@${expected}), puis relance.`,
  );
  process.exit(1);
}
const parent = join(root, "public", "pyodide");
const target = join(parent, version);

mkdirSync(target, { recursive: true });
for (const entry of readdirSync(parent)) {
  if (entry !== version) rmSync(join(parent, entry), { recursive: true, force: true });
}
let copied = 0;
for (const file of FILES) {
  const from = join(source, file);
  const to = join(target, file);
  const src = statSync(from);
  let dst = null;
  try {
    dst = statSync(to);
  } catch {}
  // Déjà à jour (même taille, pas plus ancien que la source) : rien à copier.
  if (dst && dst.size === src.size && dst.mtimeMs >= src.mtimeMs) continue;
  copyFileSync(from, to);
  copied++;
}
console.log(`pyodide ${version} : ${copied} fichier(s) copié(s) vers public/pyodide/${version}/`);
