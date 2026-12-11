import type { GameEvent } from "../../engine/events/eventLog";
import type { MissionDefinition } from "../../engine/game/missionTypes";
import {
  AUTH_LOG,
  BRIEFING,
  DEBRIEF,
  FLAG,
  GUIDES,
  HINTS,
  HOST_IP,
  INVENTORY_PATH,
  OBJECTIVE_LABELS,
  PATH_CATEGORIES,
  PATH_LABELS,
  SUMMARY,
  TICKET_PATH,
  TITLE,
} from "./content";
import { createJournauxWorld } from "./world";

/** Contenu du fichier lu sur le serveur, par n'importe quelle commande (cat, less, tail, grep, awk, sort…). */
const read = (path: string) => (e: GameEvent) => e.type === "file_read" && e.host === HOST_IP && e.path === path;

/**
 * Comment le joueur a obtenu sa réponse, d'après les événements qui précèdent sa première bonne réponse.
 * Compter avec awk, avec cut ou avec grep -c ne laisse aucune trace différente dans le monde (tous lisent
 * auth.log) : les chemins se distinguent donc par les fichiers produits. « Par étapes » : un fichier écrit
 * par le joueur (> echecs.txt, tee, cp…) puis relu, après une lecture du journal. « Un seul tube » : la
 * réponse lue directement dans le terminal, sans fichier intermédiaire relu. Les deux s'excluent et ne
 * changent plus après la capture.
 */
function approach(ev: readonly GameEvent[]): "tube" | "fichier" | null {
  const captured = ev.findIndex((e) => e.type === "flag_submitted" && e.correct);
  if (captured < 0) return null;
  const before = ev.slice(0, captured);
  const logRead = before.findIndex(read(AUTH_LOG));
  if (logRead < 0) return null;
  const written = new Set<string>();
  for (let i = 0; i < before.length; i++) {
    const e = before[i];
    if (e.type === "file_created" || e.type === "file_modified") {
      if (e.host === HOST_IP && e.path !== AUTH_LOG) written.add(e.path);
    } else if (e.type === "file_read" && e.host === HOST_IP && written.has(e.path) && i > logRead) return "fichier";
  }
  return "tube";
}

export const linuxJournaux: MissionDefinition = {
  id: "linux-journaux",
  order: 11,
  title: TITLE,
  domain: "linux",
  difficulty: 2,
  xp: 100,
  summary: SUMMARY,
  briefing: BRIEFING,
  scope: [HOST_IP],
  objectives: [
    {
      id: "lire-ticket",
      label: OBJECTIVE_LABELS.lireTicket,
      guide: GUIDES.lireTicket,
      isDone: (ev) => ev.some(read(TICKET_PATH)),
      hints: HINTS.lireTicket,
    },
    {
      id: "ouvrir-journal",
      label: OBJECTIVE_LABELS.ouvrirJournal,
      guide: GUIDES.ouvrirJournal,
      isDone: (ev) => ev.some(read(AUTH_LOG)),
      hints: HINTS.ouvrirJournal,
    },
    {
      id: "inventaire",
      label: OBJECTIVE_LABELS.inventaire,
      guide: GUIDES.inventaire,
      isDone: (ev) => ev.some(read(INVENTORY_PATH)),
      hints: HINTS.inventaire,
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
    { id: "tube-direct", label: PATH_LABELS.tube, category: PATH_CATEGORIES.tube, achieved: (ev) => approach(ev) === "tube" },
    { id: "fichier-intermediaire", label: PATH_LABELS.fichier, category: PATH_CATEGORIES.fichier, achieved: (ev) => approach(ev) === "fichier" },
  ],
  debrief: DEBRIEF,
  createWorld: createJournauxWorld,
};
