import { useCallback, useEffect, useRef, useState } from "react";
import type { MissionRun } from "@/engine/game/missionRun";

export type SyncStatus = "idle" | "saving" | "saved" | "error" | "expired";
export type SyncState = { status: SyncStatus; message?: string };

const RETRY_LATER = "Sauvegarde momentanément impossible — nouvel essai à ta prochaine commande.";
const TOO_LONG = "Cette partie est trop longue pour être sauvegardée. Recommence-la pour continuer à sauvegarder.";
/** 422 : le rejeu serveur a dépassé son budget (ou son processus a été arrêté) ; le journal ne fait que grandir. */
const TOO_HEAVY =
  "Cette partie est devenue trop longue à vérifier pour être sauvegardée : recommence la mission pour sauvegarder à nouveau ta progression.";
const INVALID = "Une commande de cette partie est invalide : la sauvegarde est suspendue. Recommence la partie pour la reprendre.";
const RESTART_FAILED = "Impossible de recommencer — vérifie ta connexion et réessaie.";
const RESTARTED_ELSEWHERE = "Cette partie a été recommencée dans un autre onglet : recharge la page pour continuer à sauvegarder.";
const RETRY_429_DELAY_MS = 400;
/** Budget d'une requête `keepalive` (64 Ko pour toutes celles en cours, marge pour l'enveloppe), comme l'Atelier. */
const KEEPALIVE_BUDGET_BYTES = 60_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/**
 * Corps d'une sauvegarde : le journal et la date de début de la partie (départ de son horloge simulée),
 * retenue par le serveur à la première sauvegarde seulement.
 */
const saveBody = (run: MissionRun, json: string) => `{"actions":${json},"startedAt":${JSON.stringify(run.startedAt.toISOString())}}`;

/**
 * Le journal contient la capture : flag accepté et aucun script en cours (les événements d'un script
 * précèdent l'ajout de son action au journal, à sa fin).
 */
const hasCapture = (run: MissionRun) => run.phase() !== "attack" && !run.scriptRunning();

/**
 * Sauvegarde automatique de la partie : après chaque événement, envoie TOUTE la liste d'actions (et la
 * date de début de la partie).
 * Une requête à la fois ; si la liste change pendant l'envoi, la plus récente part ensuite.
 * `restart` attend la fin de l'envoi en cours puis supprime la sauvegarde (aucune écriture après).
 *
 * Fermeture ou masquage de la page (`beforeunload`, `pagehide`, onglet masqué) : `beforeExit` enregistre
 * d'abord ce qui attend encore dans la partie (brouillons de correction), puis le journal part en
 * `keepalive` (la requête survit à la fermeture) si aucune requête n'est en cours et qu'il tient dans le
 * budget ; sinon il part dès que possible, et `beforeunload` avertit si `beforeExit` avait des brouillons.
 *
 * `captureSaved` : le serveur a enregistré un journal qui contient la capture du flag (partie restaurée
 * déjà capturée, ou envoi réussi après la capture). Avant, la réussite n'est pas encore acquise côté serveur.
 *
 * Date de début : chaque réponse donne celle que le serveur a retenue pour la partie (son rejeu en part).
 * Si elle diffère de celle de `run` (date refusée, partie recréée entre-temps par un autre onglet ou par
 * un envoi tardif), `onStartedAt` la reçoit : la partie doit être rejouée avec elle (`MissionView`).
 *
 * `resumed` : état de la sauvegarde d'une partie rejouée ainsi (dernier journal enregistré, capture
 * enregistrée) ; sans lui, le journal de `run` est supposé enregistré (partie restaurée depuis le serveur).
 */
export function useRunSync(
  run: MissionRun,
  missionId: string,
  opts: {
    beforeExit?: () => boolean;
    onStartedAt?: (startedAt: string) => void;
    resumed?: { savedJson: string | null; captureSaved: boolean };
  } = {},
) {
  const [state, setState] = useState<SyncState>({ status: "idle" });
  // Partie restaurée : son journal est celui du serveur.
  const [captureSaved, setCaptureSaved] = useState(() => opts.resumed?.captureSaved ?? hasCapture(run));
  // `restartedElsewhere` : partie recommencée dans un autre onglet (409) ; cet onglet n'envoie plus rien.
  const ctl = useRef({ busy: null as Promise<void> | null, dirty: false, stopped: false, exiting: false, restartedElsewhere: false });
  /** JSON confié à une requête `keepalive` (pas de second envoi au même départ). */
  const exitSent = useRef<string | null>(null);
  const beforeExit = useRef(opts.beforeExit);
  const onStartedAt = useRef(opts.onStartedAt);
  useEffect(() => {
    beforeExit.current = opts.beforeExit;
    onStartedAt.current = opts.onStartedAt;
  });
  /** JSON du dernier journal enregistré côté serveur (au départ : celui de la partie restaurée). */
  const saved = useRef<string | null>(opts.resumed ? opts.resumed.savedJson : null);
  const url = `/api/missions/${encodeURIComponent(missionId)}/run`;

  /** Réponse d'une sauvegarde réussie : date de début retenue par le serveur, comparée à celle de la partie. */
  const checkStart = useCallback(
    async (res: Response) => {
      const body: unknown = await res.json().catch(() => null);
      const startedAt = typeof body === "object" && body !== null ? (body as { startedAt?: unknown }).startedAt : undefined;
      if (typeof startedAt === "string" && startedAt !== run.startedAt.toISOString()) onStartedAt.current?.(startedAt);
    },
    [run],
  );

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
      const captured = hasCapture(run);
      // Journal inchangé depuis le dernier envoi réussi (événements d'un script en cours, dont l'action
      // n'est ajoutée qu'à la fin) : rien à envoyer.
      if (json === saved.current) return;
      setState({ status: "saving" });
      let next: SyncState;
      try {
        const res = await fetch(url, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: saveBody(run, json),
        });
        if (res.ok) {
          saved.current = json;
          if (captured) setCaptureSaved(true);
          await checkStart(res);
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
        } // Rejeu serveur refusé (hors budget, processus de rejeu arrêté) : le journal ne fait que grandir, la
        // partie ne sera sans doute plus sauvegardable ; la commande suivante renvoie quand même toute la liste
        // (un arrêt du processus de rejeu peut être passager).
        else if (res.status === 422) next = { status: "error", message: TOO_HEAVY };
        // Serveur occupé (503) : la commande suivante renvoie toute la liste.
        else if (res.status === 503) next = { status: "error", message: RETRY_LATER };
        // Partie recommencée ailleurs pendant la vérification : cet onglet n'est plus à jour, il n'envoie plus rien
        // (un nouvel envoi recréerait la partie effacée).
        else if (res.status === 409) {
          c.stopped = c.restartedElsewhere = true;
          next = { status: "error", message: RESTARTED_ELSEWHERE };
        } else if (res.status === 413) next = { status: "error", message: TOO_LONG };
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
  }, [run, url, checkStart]);

  const kick = useCallback(
    function kickLoop() {
      const c = ctl.current;
      if (c.stopped) return;
      // Pendant le départ de la page, l'envoi est décidé par `sendOnExit`.
      if (c.exiting) return;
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

  /** Le journal de départ est-il connu du serveur ? Fixé au premier montage (partie restaurée : oui). */
  const started = useRef(opts.resumed !== undefined);
  useEffect(() => {
    const current = JSON.stringify(run.actions());
    if (!started.current) {
      started.current = true;
      saved.current = current;
    }
    // Retour à l'écran (Activity), partie rejouée avec une autre date : ce qui n'est pas encore enregistré
    // (fin d'un script interrompu, envoi échoué, envoi en cours au moment du rejeu) part tout de suite.
    else if (current !== saved.current) kick();
    return run.subscribe(kick);
  }, [run, kick]);

  useEffect(() => {
    const c = ctl.current;
    /** Vrai si tout est enregistré ou confié à une requête `keepalive`. */
    const sendOnExit = (): { sent: boolean; drafts: boolean } => {
      c.exiting = true;
      let drafts = false;
      try {
        drafts = beforeExit.current?.() ?? false;
      } finally {
        c.exiting = false;
      }
      if (c.stopped) return { sent: true, drafts };
      const json = JSON.stringify(run.actions());
      if (json === saved.current || json === exitSent.current) return { sent: true, drafts };
      const body = saveBody(run, json);
      // Une requête en cours (l'ordre ne serait plus garanti) ou un journal trop gros : envoi normal.
      if (c.busy || new TextEncoder().encode(body).length > KEEPALIVE_BUDGET_BYTES) {
        kick();
        return { sent: false, drafts };
      }
      exitSent.current = json;
      const captured = hasCapture(run);
      const p = fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body, keepalive: true })
        .then(async (res) => {
          if (res.ok) {
            saved.current = json;
            if (captured) setCaptureSaved(true);
            setState({ status: "saved" });
            await checkStart(res);
          } else if (res.status === 409) {
            // Partie recommencée ailleurs : aucun nouvel envoi (il recréerait la partie effacée).
            c.stopped = c.restartedElsewhere = true;
            setState({ status: "error", message: RESTARTED_ELSEWHERE });
          }
        })
        .catch(() => {})
        .finally(() => {
          if (exitSent.current === json) exitSent.current = null;
          c.busy = null;
          // Ce qui a changé entre-temps (page de nouveau affichée) part ensuite.
          if (JSON.stringify(run.actions()) !== saved.current) kick();
        });
      c.busy = p;
      return { sent: true, drafts };
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const { sent, drafts } = sendOnExit();
      if (sent || !drafts) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const onHide = () => void sendOnExit();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onHide();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [run, url, kick, checkStart]);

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
    // Échec : la sauvegarde reprend, sauf si la partie a été recommencée dans un autre onglet (409).
    c.stopped = c.restartedElsewhere;
    // Ce qui a changé pendant l'attente (fin d'un script, commande) n'a pas pu partir : envoyé d'abord,
    // puis l'échec de « Recommencer » est affiché (il ne doit pas être remplacé par « Sauvegardé »).
    if (JSON.stringify(run.actions()) !== saved.current) {
      kick();
      while (c.busy) await c.busy;
    }
    setState(failure);
    return false;
  }, [run, url, kick]);

  /** Dernier journal enregistré côté serveur (JSON), pour reprendre la sauvegarde d'une partie rejouée. */
  const savedJson = useCallback(() => saved.current, []);

  return { ...state, captureSaved, restart, savedJson };
}
