/**
 * Point d'entrée du worker de rejeu (`node:worker_threads`), lancé par `pool.ts` avec des limites de
 * mémoire (`resourceLimits`) et un délai dur : un défaut de coût du moteur fait échouer ce worker, jamais
 * le processus du serveur. Rejoue avec les missions réelles uniquement (aucune mission de test).
 * Compilé par Next (`new Worker(new URL("./worker.ts", import.meta.url))`) ; chargé par `tsx` sous Vitest.
 */
import { parentPort } from "node:worker_threads";
import { serveReplays } from "./protocol";
import { replayRun } from "./replay";

if (!parentPort) throw new Error("worker de rejeu : à lancer dans un worker_threads.");
serveReplays(parentPort, (input) => replayRun(input));
