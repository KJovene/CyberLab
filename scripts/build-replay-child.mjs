// Compile le processus de rejeu des sauvegardes (`src/server/replay/child.ts`, moteur et missions compris)
// en un seul fichier CommonJS, sans dépendance à charger à l'exécution. Lancé par `postbuild` après
// `next build` : écrit `.next/standalone/replay-child.cjs`, à côté de `server.js` (l'image Docker copie
// tout `.next/standalone`). Autre destination : `node scripts/build-replay-child.mjs <fichier>`.
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outfile = resolve(process.argv[2] ?? join(root, ".next", "standalone", "replay-child.cjs"));

if (process.argv[2] === undefined && !existsSync(join(root, ".next", "standalone", "server.js"))) {
  console.error("[build-replay-child] .next/standalone/server.js introuvable : lance d'abord `next build`.");
  process.exit(1);
}

await build({
  absWorkingDir: root,
  entryPoints: [join(root, "src", "server", "replay", "child.ts")],
  outfile,
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  minify: true,
  sourcemap: false,
  legalComments: "none",
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"' },
});
console.log(`[build-replay-child] ${outfile}`);
