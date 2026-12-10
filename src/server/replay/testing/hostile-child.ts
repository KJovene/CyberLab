/**
 * Processus de rejeu POUR LES TESTS UNIQUEMENT (jamais référencé par le code de production) : le moteur
 * réel, précédé d'un « moteur de test » qui reconnaît quelques lignes hostiles et simule un défaut de coût
 * du moteur. Vérifie que le pool contient ces défauts dans le processus de rejeu.
 *
 * - `__memoire__` : tableau de tableaux sans limite ; `__map__` : Map sans limite ;
 * - `__tableau__` : un seul tableau géant ; `__join__` : `join` de grandes chaînes en boucle ;
 * - `__boucle__` : boucle infinie sans consulter le budget ; `__regex__` : retour arrière catastrophique ;
 * - `__pause__ <ms>` : bloque <ms> millisecondes puis rejoue normalement ;
 * - `__plante__` : erreur ordinaire ; `__sortie__` : `process.exit(3)` sans réponse.
 */
import { serveReplays } from "../protocol";
import { replayRun, type ReplayInput } from "../replay";

const keep: unknown[] = [];

function hostile(input: ReplayInput) {
  for (const a of input.actions) {
    if (a.type !== "cmd") continue;
    const line = String((a as { line?: unknown }).line);
    if (line === "__memoire__") for (let i = 0; ; i++) keep.push(new Array(100_000).fill(i));
    if (line === "__map__") {
      const m = new Map<number, { i: number }>();
      keep.push(m);
      for (let i = 0; ; i++) m.set(i, { i });
    }
    if (line === "__tableau__") keep.push(new Array(2e8).fill(0));
    if (line === "__join__") {
      const parts = new Array(1e7).fill("abcdefghij");
      for (;;) keep.push(parts.join(""));
    }
    if (line === "__boucle__") {
      for (;;) {
        // Ne consulte jamais le budget.
      }
    }
    if (line === "__regex__") keep.push(/^(a+)+$/.test(`${"a".repeat(40)}b`));
    if (line.startsWith("__pause__ ")) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(line.slice("__pause__ ".length)));
    }
    if (line === "__plante__") throw new Error("défaut du moteur de test");
    if (line === "__sortie__") process.exit(3);
  }
  const actions = input.actions.filter((a) => !(a.type === "cmd" && String((a as { line?: unknown }).line).startsWith("__")));
  return replayRun({ ...input, actions });
}

serveReplays(hostile);
