// `npm start` : lance le build de production (`output: "standalone"`) en local, comme le fait l'image
// Docker. `next start` ne convient pas à cette sortie (avertissement de Next). Après `npm run build` :
// copie `public/`, `.next/static/` et `drizzle/` à côté de `.next/standalone/server.js`, charge les
// fichiers `.env*` comme `next start`, puis démarre le serveur.
import { cpSync, existsSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const standalone = join(root, ".next", "standalone");
const server = join(standalone, "server.js");

if (!existsSync(server)) {
  console.error("[start] .next/standalone/server.js introuvable : lance d'abord `npm run build`.");
  process.exit(1);
}
// Processus de rejeu des sauvegardes, compilé par `postbuild` (`next build` seul ne le produit pas).
if (!existsSync(join(standalone, "replay-child.cjs"))) {
  console.error("[start] .next/standalone/replay-child.cjs introuvable : lance `npm run build` (pas `next build` seul).");
  process.exit(1);
}

for (const [from, to] of [
  ["public", "public"],
  [join(".next", "static"), join(".next", "static")],
  ["drizzle", "drizzle"],
]) {
  rmSync(join(standalone, to), { recursive: true, force: true });
  cpSync(join(root, from), join(standalone, to), { recursive: true });
}

// Mêmes fichiers d'environnement que `next start` (.env.production.local, .env.local, .env.production, .env).
nextEnv.loadEnvConfig(root, false);

// server.js se place dans .next/standalone : un chemin relatif de base désignerait un autre fichier.
// On le résout depuis la racine du projet (défaut : data/cyberlab.db, la base de `npm run dev`).
const url = process.env.DATABASE_URL?.trim() || "file:./data/cyberlab.db";
const file = url.startsWith("file:") ? url.slice("file:".length) : url;
const databaseUrl = file === ":memory:" || isAbsolute(file) ? url : `file:${resolve(root, file)}`;

const child = spawn(process.execPath, [server], {
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "production", DATABASE_URL: databaseUrl },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
