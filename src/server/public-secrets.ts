/**
 * Secrets publics (ils sont dans le dépôt) : utilisables en développement et en test seulement,
 * refusés en production par `getAuthSecret`. Pas de `server-only` : `playwright.config.ts` l'importe.
 */

/** Secret de repli en développement quand `BETTER_AUTH_SECRET` est absent. */
export const DEV_ONLY_SECRET = "cyberlab-dev-only-secret--never-use-in-production";

/** Secret du serveur des tests de bout en bout (`playwright.config.ts`). */
export const E2E_ONLY_SECRET = "e2e-only-secret-0123456789abcdefghijklmnopqrstuvwxyz";
