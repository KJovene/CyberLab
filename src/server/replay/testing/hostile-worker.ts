/**
 * Worker de rejeu POUR LES TESTS UNIQUEMENT (jamais référencé par le code de production) : le moteur
 * réel, précédé d'un « moteur de test » qui reconnaît quelques lignes hostiles et simule un défaut de
 * coût du moteur. Permet de vérifier que le pool contient ces défauts (mémoire, délai, plantage).
 *
 * - `__memoire__` : alloue sans limite (le worker doit mourir sur `resourceLimits`) ;
 * - `__boucle__` : boucle infinie sans consulter le budget (le délai dur doit tuer le worker) ;
 * - `__pause__ <ms>` : bloque le worker <ms> millisecondes puis rejoue normalement ;
 * - `__plante__` : lève une erreur ordinaire ;
 * - `__sortie__` : arrête le worker (process.exit) sans réponse.
 */
import { parentPort } from "node:worker_threads";
import { serveReplays } from "../protocol";
import { replayRun, type ReplayInput } from "../replay";

function hostile(input: ReplayInput) {
  for (const a of input.actions) {
    if (a.type !== "cmd" || typeof (a as { line?: unknown }).line !== "string") continue;
    const line = (a as { line: string }).line;
    if (line === "__memoire__") {
      const keep: number[][] = [];
      for (let i = 0; ; i++) keep.push(new Array(100_000).fill(i));
    }
    if (line === "__boucle__") {
      for (;;) {
        // Ne consulte jamais le budget.
      }
    }
    if (line.startsWith("__pause__ ")) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(line.slice("__pause__ ".length)));
    }
    if (line === "__plante__") throw new Error("défaut du moteur de test");
    if (line === "__sortie__") process.exit(3);
  }
  return replayRun({ ...input, actions: input.actions.filter((a) => !(a.type === "cmd" && String((a as { line: string }).line).startsWith("__"))) });
}

if (!parentPort) throw new Error("hostile-worker : à lancer dans un worker_threads.");
serveReplays(parentPort, hostile);
