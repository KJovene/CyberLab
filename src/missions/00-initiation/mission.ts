import type { MissionDefinition } from "../../engine/game/missionTypes";
import {
  BRIEFING,
  DEBRIEF,
  FLAG,
  GUIDES,
  HINTS,
  OBJECTIVE_LABELS,
  PATH_CATEGORY,
  PATH_LABEL,
  SUMMARY,
  TARGET_IP,
  TITLE,
} from "./content";
import { createInitiationWorld } from "./world";

export const initiation: MissionDefinition = {
  id: "initiation",
  order: 0,
  title: TITLE,
  domain: "bases",
  difficulty: 1,
  xp: 100,
  summary: SUMMARY,
  briefing: BRIEFING,
  scope: [TARGET_IP],
  objectives: [
    {
      id: "lire-ordre",
      label: OBJECTIVE_LABELS.lireOrdre,
      guide: GUIDES.lireOrdre,
      isDone: (ev) => ev.some((e) => e.type === "file_read" && e.host === "10.10.0.2" && e.path === "/home/recrue/mission.txt"),
      hints: HINTS.lireOrdre,
    },
    {
      id: "scanner",
      label: OBJECTIVE_LABELS.scanner,
      guide: GUIDES.scanner,
      isDone: (ev) => ev.some((e) => e.type === "port_discovered" && e.host === TARGET_IP && e.port === 80),
      hints: HINTS.scanner,
    },
    {
      id: "visiter",
      label: OBJECTIVE_LABELS.visiter,
      guide: GUIDES.visiter,
      isDone: (ev) => ev.some((e) => e.type === "http_request" && e.host === TARGET_IP && (e.path === "/" || e.path === "/index.html") && e.status === 200),
      hints: HINTS.visiter,
    },
    {
      id: "connexion",
      label: OBJECTIVE_LABELS.connexion,
      guide: GUIDES.connexion,
      isDone: (ev) => ev.some((e) => e.type === "login_success" && e.host === TARGET_IP),
      hints: HINTS.connexion,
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
    {
      id: "commentaire-html",
      label: PATH_LABEL,
      category: PATH_CATEGORY,
      achieved: (ev) => ev.some((e) => e.type === "login_success" && e.user === "webadmin"),
    },
  ],
  debrief: DEBRIEF,
  createWorld: createInitiationWorld,
};
