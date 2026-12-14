import type { GameEvent } from "../../engine/events/eventLog";
import type { MissionDefinition } from "../../engine/game/missionTypes";
import {
  BRIEFING,
  CRON_PATH,
  DEBRIEF,
  FLAG,
  GUIDES,
  HINTS,
  HOG_SCRIPT,
  HOST_IP,
  OBJECTIVE_LABELS,
  PATH_CATEGORIES,
  PATH_LABELS,
  PLAYER_CRONTAB,
  RENDER_PORT,
  SUMMARY,
  TITLE,
} from "./content";
import { createProcessusWorld } from "./world";

const onHost = (e: GameEvent): boolean => "host" in e && e.host === HOST_IP;
const hogKilled = (e: GameEvent) => e.type === "process_killed" && e.host === HOST_IP && e.command.includes(HOG_SCRIPT);
const hogRespawned = (e: GameEvent) => e.type === "process_respawned" && e.host === HOST_IP && e.command.includes(HOG_SCRIPT);

/** Événements antérieurs à la première bonne réponse (tous, sans capture) : l'état jugé est celui de la capture. */
function untilCapture(ev: readonly GameEvent[]): readonly GameEvent[] {
  const captured = ev.findIndex((e) => e.type === "flag_submitted" && e.correct);
  return captured < 0 ? ev : ev.slice(0, captured);
}

/**
 * Déroulé de la partie, événement par événement :
 * - `sources` : crontabs qui relancent le script. Au départ /etc/cron.d/miniatures ; une crontab supprimée
 *   ou réécrite en sort ; la crontab du joueur y revient quand le monde voit dans son contenu une tâche qui
 *   le lance (`file_matched` « relance », même règle que la relance du moteur, `cronLineRuns`). Le joueur ne
 *   peut écrire aucune autre crontab (/etc/cron.d et /etc/crontab sont à root, sa délégation ne fait que
 *   supprimer).
 * - `running` : le script tourne (tué : `process_killed` ; relancé par cron : `process_respawned`, au début
 *   de la ligne qui suit sa mort tant qu'une source existe).
 * - `respawned` : cron l'a relancé au moins une fois après que le joueur l'a tué.
 * - `rendu` : la page du service de rendu a été consultée alors que tout était réglé.
 */
function replay(ev: readonly GameEvent[]): { sources: number; running: boolean; respawned: boolean; rendu: boolean } {
  const sources = new Set([CRON_PATH]);
  let running = true;
  let respawned = false;
  let rendu = false;
  for (const e of ev) {
    if (!onHost(e)) continue;
    if (e.type === "file_deleted" && sources.has(e.path)) sources.delete(e.path);
    else if ((e.type === "file_created" || e.type === "file_modified") && e.path === PLAYER_CRONTAB) sources.delete(e.path);
    else if (e.type === "file_matched" && e.path === PLAYER_CRONTAB && e.check === "relance") sources.add(e.path);
    else if (hogKilled(e)) running = false;
    else if (hogRespawned(e)) {
      running = true;
      respawned = true;
    } else if (e.type === "http_request" && e.port === RENDER_PORT && e.status === 200 && sources.size === 0 && !running) rendu = true;
  }
  return { sources: sources.size, running, respawned, rendu };
}

/** Plus aucune tâche ne relance le script, d'après les événements jusqu'à la capture. */
const noSource = (ev: readonly GameEvent[]) => replay(untilCapture(ev)).sources === 0;
/** Plus de tâche, et le script n'a pas été relancé depuis qu'il a été tué : arrêté pour de bon. */
const stoppedForGood = (ev: readonly GameEvent[]) => {
  const s = replay(untilCapture(ev));
  return s.sources === 0 && !s.running;
};

/**
 * Ordre suivi, jugé à la capture (le code n'est affiché que lorsque tout est réglé) : le processus est revenu
 * (tué pendant que la tâche existait, cron l'a relancé), ou la tâche a été retirée avant que cron ne le relance.
 * Sans capture, ou capture alors que l'état n'était pas réglé (code connu d'avance), aucun chemin.
 */
function order(ev: readonly GameEvent[]): "tuer" | "cron" | null {
  const captured = ev.findIndex((e) => e.type === "flag_submitted" && e.correct);
  if (captured < 0) return null;
  const s = replay(ev.slice(0, captured));
  if (s.sources > 0 || s.running) return null;
  return s.respawned ? "tuer" : "cron";
}

export const linuxProcessus: MissionDefinition = {
  id: "linux-processus",
  order: 13,
  title: TITLE,
  thematique: "linux",
  niveau: 2,
  format: "scenario",
  etiquettes: ["processus", "taches-planifiees", "services", "ps", "kill", "sudo", "curl"],
  xp: 120,
  summary: SUMMARY,
  briefing: BRIEFING,
  scope: [HOST_IP],
  objectives: [
    {
      id: "arreter",
      label: OBJECTIVE_LABELS.arreter,
      guide: GUIDES.arreter,
      isDone: (ev) => ev.some(hogKilled),
      hints: HINTS.arreter,
    },
    {
      // Toute lecture du fichier de la tâche (cat, less, grep -r /etc/cron.d…).
      id: "trouver",
      label: OBJECTIVE_LABELS.trouver,
      guide: GUIDES.trouver,
      isDone: (ev) => ev.some((e) => e.type === "file_read" && e.host === HOST_IP && e.path === CRON_PATH),
      hints: HINTS.trouver,
    },
    {
      id: "retirer",
      label: OBJECTIVE_LABELS.retirer,
      guide: GUIDES.retirer,
      isDone: noSource,
      hints: HINTS.retirer,
    },
    {
      id: "definitif",
      label: OBJECTIVE_LABELS.definitif,
      guide: GUIDES.definitif,
      isDone: stoppedForGood,
      hints: HINTS.definitif,
    },
    {
      // La page du service de rendu (port trouvé avec ss) consultée une fois le processeur libéré pour de bon.
      id: "rendu",
      label: OBJECTIVE_LABELS.rendu,
      guide: GUIDES.rendu,
      isDone: (ev) => replay(untilCapture(ev)).rendu,
      hints: HINTS.rendu,
    },
    {
      id: "flag",
      label: OBJECTIVE_LABELS.flag,
      guide: GUIDES.flag,
      isDone: (ev) => ev.some((e) => e.type === "flag_submitted" && e.correct),
      hints: HINTS.flag,
    },
  ],
  flag: FLAG,
  paths: [
    { id: "tuer-d-abord", label: PATH_LABELS.tuer, category: PATH_CATEGORIES.tuer, achieved: (ev) => order(ev) === "tuer" },
    { id: "cron-d-abord", label: PATH_LABELS.cron, category: PATH_CATEGORIES.cron, achieved: (ev) => order(ev) === "cron" },
  ],
  debrief: DEBRIEF,
  createWorld: createProcessusWorld,
};
