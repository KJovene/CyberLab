/**
 * Point d'entrée du processus de rejeu, lancé par `pool.ts` (`child_process.fork`) avec un tas V8 borné
 * (`--max-old-space-size`) et un délai dur. Un défaut de coût du moteur (mémoire épuisée : arrêt fatal de
 * V8 ; boucle sans fin : `SIGKILL`) ne tue que ce processus, jamais le serveur. Rejoue avec les missions
 * réelles uniquement (aucune mission de test).
 *
 * Production : compilé en `replay-child.cjs` à côté de `server.js` (`scripts/build-replay-child.mjs`,
 * après `next build`). Développement et tests : chargé depuis les sources par `tsx`.
 */
import { writeFileSync } from "node:fs";
import { serveReplays } from "./protocol";
import { replayRun } from "./replay";

// Linux : si la mémoire du conteneur vient à manquer, le noyau tue ce processus avant le serveur.
if (process.platform === "linux") {
  try {
    writeFileSync("/proc/self/oom_score_adj", "1000");
  } catch {
    // Sans effet ailleurs (ou interdit) : la limite du tas reste la protection principale.
  }
}

serveReplays((input) => replayRun(input));
