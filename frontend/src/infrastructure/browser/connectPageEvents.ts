import type { RunSynchronizers } from "@/application/RunSynchronizers";

/**
 * Relie les sauvegardes à la vie de la page : tout part quand elle est masquée ou se ferme, et rien n'attend l'essai
 * prévu quand le joueur ou le réseau revient. Renvoie la fonction qui défait ces liens.
 */
export function connectPageEvents(saves: Pick<RunSynchronizers, "retry" | "flush">): () => void {
  const connection = new AbortController();
  const { signal } = connection;
  const retry = () => saves.retry();
  window.addEventListener("online", retry, { signal });
  window.addEventListener("focus", retry, { signal });
  window.addEventListener("pagehide", () => saves.flush(), { signal });
  document.addEventListener("visibilitychange", () => (document.visibilityState === "hidden" ? saves.flush() : saves.retry()), { signal });
  return () => connection.abort();
}
