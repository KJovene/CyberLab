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

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [{ source: "/:path*", headers: CROSS_ORIGIN_ISOLATION }];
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
