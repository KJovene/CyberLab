import type { NextConfig } from "next";
import { securityHeaders, workerScriptCsp } from "./src/lib/security-headers";
import { PYODIDE_PATH } from "./src/runtime/pyodide-path";

/**
 * Isolation cross-origin (COOP + COEP) sur toutes les réponses : pages, `_next/*` (dont les workers)
 * et fichiers publics (`/pyodide/*`). Nécessaire à `SharedArrayBuffer` (input() et réseau synchrones,
 * interruption de Python). Les ressources de même origine n'ont pas besoin d'en-tête CORP.
 */
const CROSS_ORIGIN_ISOLATION = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
];

/**
 * Plafond du corps d'une requête que le proxy met en mémoire (au-delà, il le TRONQUE sans erreur).
 * Doit dépasser `MAX_RUN_BODY_BYTES` (≈ 16,1 Mo, sauvegarde d'une partie, `src/server/progress.ts`) :
 * un corps accepté passe intact, un corps trop gros reste détecté par la route (413). Vérifié par un test.
 */
const PROXY_MAX_BODY_BYTES = 16 * 1024 * 1024;

const nextConfig: NextConfig = {
  // Image Docker : `.next/standalone/server.js` + seulement les node_modules tracés (dont les binaires de
  // better-sqlite3). `public/`, `.next/static/` et `drizzle/` sont copiés à côté par le Dockerfile.
  output: "standalone",
  // Le rejeu des sauvegardes tourne dans `replay-child.cjs`, compilé à côté de `server.js` après le build
  // (`postbuild`). Sa source (chemin de `next dev`, lu par `src/server/replay/pool.ts`) n'a rien à faire
  // dans la sortie `standalone`.
  outputFileTracingExcludes: { "/**": ["./src/server/replay/**"] },
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    proxyClientMaxBodySize: PROXY_MAX_BODY_BYTES,
  },
  async headers() {
    return [
      // HSTS compris au build de production (Strict-Transport-Security, voir security-headers.ts).
      { source: "/:path*", headers: [...CROSS_ORIGIN_ISOLATION, ...securityHeaders(process.env.NODE_ENV)] },
      // Les workers (Turbopack) démarrent depuis /_next/static/chunks/. Politique de repli ('self') :
      // `src/proxy.ts` la remplace à l'exécution par celle qui restreint les chemins à l'origine de
      // `BETTER_AUTH_URL` (lue au démarrage du serveur, pas au build : l'image Docker est configurée après).
      {
        source: "/_next/static/chunks/:path*",
        headers: [{ key: "Content-Security-Policy", value: workerScriptCsp(null) }],
      },
      // Pyodide sous son chemin versionné : une nouvelle version change d'adresse.
      {
        source: `${PYODIDE_PATH}:path*`,
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
