import type { NextConfig } from "next";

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
 * Politique des scripts de workers (le point d'entrée d'un worker fixe sa politique) : le code du
 * joueur ne peut rien charger ni contacter hors de l'origine (pas d'`import()` vers un autre site).
 * `unsafe-eval` : le code JS du joueur est évalué ; `wasm-unsafe-eval` : Pyodide compile son WebAssembly.
 * Sans effet sur les scripts chargés par les pages (une CSP ne s'applique qu'à un document ou un worker).
 */
const WORKER_SCRIPT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'",
  "connect-src 'self'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
].join("; ");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [
      { source: "/:path*", headers: CROSS_ORIGIN_ISOLATION },
      // Les workers (Turbopack) démarrent depuis /_next/static/chunks/.
      {
        source: "/_next/static/chunks/:path*",
        headers: [{ key: "Content-Security-Policy", value: WORKER_SCRIPT_CSP }],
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
