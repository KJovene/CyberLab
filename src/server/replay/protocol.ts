/**
 * Messages échangés (canal IPC de `child_process.fork`) entre le pool (`pool.ts`) et un processus de rejeu
 * (`child.ts`). Chargé par le processus de rejeu : n'importe ni `server-only`, ni la base, ni Next.
 */
import { ReplayBudgetError } from "@/engine/game/missionRun";
import type { ReplayInput, ReplayResult } from "./replay";

export type ReplayRequest = { id: number; input: ReplayInput };

export type ReplayResponse =
  /** Modules chargés : le processus accepte les rejeux (le délai dur ne compte pas son démarrage). */
  | { type: "ready" }
  | { type: "result"; id: number; ok: true; result: ReplayResult }
  /** `budget` : budget coopératif dépassé (`ReplayBudgetError`) ; `error` : autre erreur du moteur. */
  | { type: "result"; id: number; ok: false; kind: "budget" | "error"; message: string; stack?: string };

/**
 * Boucle d'un processus de rejeu : un rejeu par message, réponse avec le même `id`. Le processus s'arrête
 * dès que le serveur disparaît (canal IPC fermé : arrêt, plantage ou `SIGKILL` du serveur).
 */
export function serveReplays(replay: (input: ReplayInput) => ReplayResult) {
  if (!process.send) throw new Error("Processus de rejeu : à lancer avec child_process.fork (canal IPC).");
  const send = (m: ReplayResponse) => process.send?.(m);
  process.on("message", ({ id, input }: ReplayRequest) => {
    let response: ReplayResponse;
    try {
      response = { type: "result", id, ok: true, result: replay(input) };
    } catch (e) {
      const kind = e instanceof ReplayBudgetError ? "budget" : "error";
      const error = e instanceof Error ? e : new Error(String(e));
      response = { type: "result", id, ok: false, kind, message: error.message, stack: error.stack };
    }
    send(response);
  });
  process.on("disconnect", () => process.exit(0));
  send({ type: "ready" });
}
