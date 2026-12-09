import { useCallback, useEffect, useRef, useState } from "react";
import type { MissionRun } from "@/engine/game/missionRun";

export type SyncStatus = "idle" | "saving" | "saved" | "error" | "expired";
export type SyncState = { status: SyncStatus; message?: string };

const RETRY_LATER = "Sauvegarde momentanément impossible — nouvel essai à ta prochaine commande.";
const TOO_LONG = "Cette partie est trop longue pour être sauvegardée. Recommence-la pour continuer à sauvegarder.";
const INVALID = "Une commande de cette partie est invalide : la sauvegarde est suspendue. Recommence la partie pour la reprendre.";
const RESTART_FAILED = "Impossible de recommencer — vérifie ta connexion et réessaie.";
const RETRY_429_DELAY_MS = 400;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Sauvegarde automatique de la partie : après chaque événement, envoie TOUTE la liste d'actions.
 * Une requête à la fois ; si la liste change pendant l'envoi, la plus récente part ensuite.
 * `restart` attend la fin de l'envoi en cours puis supprime la sauvegarde (aucune écriture après).
 */
export function useRunSync(run: MissionRun, missionId: string) {
  const [state, setState] = useState<SyncState>({ status: "idle" });
  const ctl = useRef({ busy: null as Promise<void> | null, dirty: false, stopped: false });
  /** JSON du dernier journal enregistré côté serveur (au départ : celui de la partie restaurée). */
  const saved = useRef<string | null>(null);
  const url = `/api/missions/${encodeURIComponent(missionId)}/run`;

  const loop = useCallback(async () => {
    const c = ctl.current;
    let retried429 = false;
    // Les événements partent pendant l'exécution, avant l'ajout de l'action au journal : on lit après.
    await Promise.resolve();
    while (!c.stopped) {
      c.dirty = false;
      const actions = [...run.actions()];
      if (actions.length === 0) return;
      const json = JSON.stringify(actions);
      // Journal inchangé depuis le dernier envoi réussi (événements d'un script en cours, dont l'action
      // n'est ajoutée qu'à la fin) : rien à envoyer.
      if (json === saved.current) return;
      setState({ status: "saving" });
      let next: SyncState;
      try {
        const res = await fetch(url, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: `{"actions":${json}}`,
        });
        if (res.ok) {
          saved.current = json;
          next = { status: "saved" };
        } else if (res.status === 401) {
          setState({ status: "expired" });
          return;
        } else if (res.status === 429 && !retried429) {
          // Une autre sauvegarde est en cours côté serveur : on réessaie une fois, la liste la plus récente.
          retried429 = true;
          c.dirty = true;
          await sleep(RETRY_429_DELAY_MS);
          continue;
        } // Rejeu serveur hors budget (serveur chargé) : la commande suivante renvoie toute la liste.
        else if (res.status === 422) next = { status: "error", message: RETRY_LATER };
        else if (res.status === 413) next = { status: "error", message: TOO_LONG };
        else if (res.status === 400) next = { status: "error", message: INVALID };
        else next = { status: "error" };
      } catch {
        next = { status: "error" };
      }
      if (!c.dirty) {
        setState(next);
        return;
      }
    }
  }, [run, url]);

  const kick = useCallback(
    function kickLoop() {
      const c = ctl.current;
      if (c.stopped) return;
      if (c.busy) {
        c.dirty = true;
        return;
      }
      const p = loop().finally(() => {
        c.busy = null;
        // Changement signalé après la dernière lecture du journal par la boucle (juste avant sa fin) : il repart.
        if (c.dirty) kickLoop();
      });
      c.busy = p;
    },
    [loop],
  );

  useEffect(() => {
    const current = JSON.stringify(run.actions());
    if (saved.current === null) saved.current = current;
    // Retour à l'écran (Activity) : ce qui a changé pendant qu'il était masqué (fin d'un script
    // interrompu, envoi échoué) part tout de suite.
    else if (current !== saved.current) kick();
    return run.subscribe(kick);
  }, [run, kick]);

  /** Supprime la sauvegarde (après l'envoi en cours). `true` si c'est fait. */
  const restart = useCallback(async (): Promise<boolean> => {
    const c = ctl.current;
    c.stopped = true;
    await c.busy;
    let failure: SyncState;
    try {
      const res = await fetch(url, { method: "DELETE" });
      if (res.ok) return true;
      failure = res.status === 401 ? { status: "expired" } : { status: "error", message: RESTART_FAILED };
    } catch {
      failure = { status: "error", message: RESTART_FAILED };
    }
    c.stopped = false;
    // Ce qui a changé pendant l'attente (fin d'un script, commande) n'a pas pu partir : envoyé d'abord,
    // puis l'échec de « Recommencer » est affiché (il ne doit pas être remplacé par « Sauvegardé »).
    if (JSON.stringify(run.actions()) !== saved.current) {
      kick();
      while (c.busy) await c.busy;
    }
    setState(failure);
    return false;
  }, [run, url, kick]);

  return { ...state, restart };
}
