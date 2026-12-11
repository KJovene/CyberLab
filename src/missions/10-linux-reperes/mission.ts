import type { GameEvent } from "../../engine/events/eventLog";
import type { MissionDefinition } from "../../engine/game/missionTypes";
import {
  BIG_EXPORT_PATH,
  BRIEFING,
  CONSIGNES_PATH,
  DEBRIEF,
  FLAG,
  GUIDES,
  HIDDEN_CODE_PATH,
  HINTS,
  HOST_IP,
  LAST_NOTE_PATH,
  OBJECTIVE_LABELS,
  PATH_CATEGORIES,
  PATH_LABELS,
  SUMMARY,
  TITLE,
  WELCOME_PATH,
} from "./content";
import { createReperesWorld } from "./world";

/** Contenu du fichier lu sur le poste, par n'importe quelle commande (cat, less, head, grep -r…). */
const read = (path: string) => (e: GameEvent) => e.type === "file_read" && e.host === HOST_IP && e.path === path;

export const linuxReperes: MissionDefinition = {
  id: "linux-reperes",
  order: 10,
  title: TITLE,
  domain: "linux",
  difficulty: 1,
  xp: 80,
  summary: SUMMARY,
  briefing: BRIEFING,
  scope: [HOST_IP],
  objectives: [
    {
      id: "lire-bienvenue",
      label: OBJECTIVE_LABELS.lireBienvenue,
      guide: GUIDES.lireBienvenue,
      isDone: (ev) => ev.some(read(WELCOME_PATH)),
      hints: HINTS.lireBienvenue,
    },
    {
      id: "consignes",
      label: OBJECTIVE_LABELS.consignes,
      guide: GUIDES.consignes,
      isDone: (ev) => ev.some(read(CONSIGNES_PATH)),
      hints: HINTS.consignes,
    },
    {
      // rm, find -delete, find -exec rm, ou un déplacement hors de l'arborescence (mv émet file_deleted).
      id: "gros-fichier",
      label: OBJECTIVE_LABELS.grosFichier,
      guide: GUIDES.grosFichier,
      isDone: (ev) => ev.some((e) => e.type === "file_deleted" && e.host === HOST_IP && e.path === BIG_EXPORT_PATH),
      hints: HINTS.grosFichier,
    },
    {
      id: "code",
      label: OBJECTIVE_LABELS.code,
      guide: GUIDES.code,
      isDone: (ev) => ev.some((e) => read(HIDDEN_CODE_PATH)(e) || read(LAST_NOTE_PATH)(e)),
      hints: HINTS.code,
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
  // Le code est écrit dans deux fichiers : celui que le joueur a lu dit comment il l'a trouvé. Une fouille
  // complète (grep -r) lit les deux : les deux chemins sont alors trouvés.
  paths: [
    { id: "par-nom", label: PATH_LABELS.parNom, category: PATH_CATEGORIES.parNom, achieved: (ev) => ev.some(read(HIDDEN_CODE_PATH)) },
    { id: "par-date", label: PATH_LABELS.parDate, category: PATH_CATEGORIES.parDate, achieved: (ev) => ev.some(read(LAST_NOTE_PATH)) },
  ],
  debrief: DEBRIEF,
  createWorld: createReperesWorld,
};
