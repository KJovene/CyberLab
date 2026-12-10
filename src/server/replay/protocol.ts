/**
 * Messages échangés entre le pool (`pool.ts`) et un worker de rejeu (`worker.ts`). Chargé par le worker :
 * n'importe ni `server-only`, ni la base, ni Next.
 */
import type { MessagePort } from "node:worker_threads";
import { ReplayBudgetError } from "@/engine/game/missionRun";
import type { ReplayInput, ReplayResult } from "./replay";

export type ReplayRequest = { id: number; input: ReplayInput };

export type ReplayResponse =
  /** Modules chargés : le worker accepte les rejeux (le délai dur ne compte pas son démarrage). */
  | { type: "ready" }
  | { type: "result"; id: number; ok: true; result: ReplayResult }
  /** `budget` : budget coopératif dépassé (`ReplayBudgetError`) ; `error` : autre erreur du moteur. */
  | { type: "result"; id: number; ok: false; kind: "budget" | "error"; message: string; stack?: string };

/** Boucle d'un worker : un rejeu par message, réponse avec le même `id`. */
export function serveReplays(port: MessagePort, replay: (input: ReplayInput) => ReplayResult) {
  port.on("message", ({ id, input }: ReplayRequest) => {
    let response: ReplayResponse;
    try {
      response = { type: "result", id, ok: true, result: replay(input) };
    } catch (e) {
      const kind = e instanceof ReplayBudgetError ? "budget" : "error";
      const error = e instanceof Error ? e : new Error(String(e));
      response = { type: "result", id, ok: false, kind, message: error.message, stack: error.stack };
    }
    port.postMessage(response);
  });
  port.postMessage({ type: "ready" } satisfies ReplayResponse);
}
