import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** Serveur Rust lancé en développement (`backend/README.md`) ; `API_URL` : celui des tests de bout en bout. */
const API = process.env.API_URL ?? "http://127.0.0.1:4000";

/**
 * Réglages communs à `dev` et `preview`. L'API refuse une requête venue d'une autre adresse que sa `PUBLIC_URL`
 * (`http://localhost:5180`) : le port est donc fixe, et Vite s'arrête s'il est pris.
 */
const server = {
  port: 5180,
  strictPort: true,
  proxy: { "/api": API },
  // Isolation d'origine, comme en production (scripts Python et JavaScript du joueur).
  headers: {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server,
  preview: server,
});
