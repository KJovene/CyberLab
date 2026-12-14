import type { GameEvent } from "../../engine/events/eventLog";
import type { MissionDefinition } from "../../engine/game/missionTypes";
import {
  BRIEFING,
  DEBRIEF,
  FLAG,
  GUIDES,
  HINTS,
  HOST_IP,
  OBJECTIVE_LABELS,
  PATH_CATEGORIES,
  PATH_LABELS,
  SCRIPT_PATH,
  SECRETS_PATH,
  SERVICE_USER,
  SUMMARY,
  SUPERVISION_PORT,
  TITLE,
} from "./content";
import { createDroitsWorld } from "./world";

type PermChanged = Extract<GameEvent, { type: "perm_changed" }>;

const permOf = (path: string) => (e: GameEvent): e is PermChanged => e.type === "perm_changed" && e.host === HOST_IP && e.path === path;
const isSecrets = permOf(SECRETS_PATH);
/** Plus aucun droit pour les autres comptes (chmod 600, 640, o-r, o=…). */
const secretsClosed = (e: GameEvent) => isSecrets(e) && (e.mode & 0o007) === 0;
/** Fichier confié au service : appli propriétaire, ou appli groupe d'un fichier de root. */
const entrusted = (e: PermChanged) => e.owner === SERVICE_USER || (e.owner === "root" && e.group === SERVICE_USER);
/** Script protégé : à root, sans écriture pour le groupe ni les autres. */
const scriptSafe = (e: PermChanged) => (e.mode & 0o022) === 0 && e.owner === "root";

/**
 * État actuel d'un fichier d'après son dernier changement de droits, figé à la capture (événements
 * antérieurs à la première bonne réponse) : un objectif rempli puis défait (chown lea après coup) ne
 * l'est plus, comme la page de la supervision.
 */
function lastPerm(ev: readonly GameEvent[], path: string): PermChanged | undefined {
  const captured = ev.findIndex((e) => e.type === "flag_submitted" && e.correct);
  const until = captured < 0 ? ev : ev.slice(0, captured);
  return until.filter(permOf(path)).at(-1);
}
const currently = (path: string, test: (e: PermChanged) => boolean) => (ev: readonly GameEvent[]) => {
  const last = lastPerm(ev, path);
  return last !== undefined && test(last);
};

/**
 * Lecture des secrets avec l'identité du service : `sudo -u appli cat …` émet le changement d'utilisateur
 * puis la lecture, sans autre événement entre les deux (les `command_run` ne comptent pas). Elle doit suivre
 * la fermeture du fichier : c'est la vérification que le service lit encore ses secrets.
 */
function serviceReadAfterClosing(ev: readonly GameEvent[]): boolean {
  let closed = false;
  let previous: GameEvent | undefined;
  for (const e of ev) {
    if (e.type === "command_run") continue;
    if (secretsClosed(e)) closed = true;
    if (
      closed &&
      e.type === "file_read" &&
      e.host === HOST_IP &&
      e.path === SECRETS_PATH &&
      previous?.type === "user_switched" &&
      previous.host === HOST_IP &&
      previous.to === SERVICE_USER
    ) {
      return true;
    }
    previous = e;
  }
  return false;
}

/**
 * Façon dont les secrets ont été rendus au service, d'après le dernier changement de droits du fichier
 * avant la première bonne réponse (le code n'est affiché que lorsque la supervision est au vert, ce qui
 * exige un propriétaire root ou appli) : appli propriétaire, ou root propriétaire et appli groupe. Les deux
 * s'excluent.
 */
function secretsOwnership(ev: readonly GameEvent[]): "proprietaire" | "groupe" | null {
  const captured = ev.findIndex((e) => e.type === "flag_submitted" && e.correct);
  if (captured < 0) return null;
  const last = ev.slice(0, captured).filter(isSecrets).at(-1);
  if (!last || (last.mode & 0o007) !== 0) return null;
  if (last.owner === SERVICE_USER) return "proprietaire";
  return last.owner === "root" && last.group === SERVICE_USER ? "groupe" : null;
}

export const linuxDroits: MissionDefinition = {
  id: "linux-droits",
  order: 12,
  title: TITLE,
  thematique: "linux",
  niveau: 2,
  format: "scenario",
  etiquettes: ["droits", "chmod", "sudo", "curl"],
  xp: 120,
  summary: SUMMARY,
  briefing: BRIEFING,
  scope: [HOST_IP],
  objectives: [
    {
      id: "supervision",
      label: OBJECTIVE_LABELS.supervision,
      guide: GUIDES.supervision,
      isDone: (ev) => ev.some((e) => e.type === "http_request" && e.host === HOST_IP && e.port === SUPERVISION_PORT && e.status === 200),
      hints: HINTS.supervision,
    },
    {
      id: "confier",
      label: OBJECTIVE_LABELS.confier,
      guide: GUIDES.confier,
      isDone: currently(SECRETS_PATH, entrusted),
      hints: HINTS.confier,
    },
    {
      id: "secrets",
      label: OBJECTIVE_LABELS.secrets,
      guide: GUIDES.secrets,
      isDone: currently(SECRETS_PATH, (e) => (e.mode & 0o007) === 0),
      hints: HINTS.secrets,
    },
    {
      id: "script",
      label: OBJECTIVE_LABELS.script,
      guide: GUIDES.script,
      isDone: currently(SCRIPT_PATH, scriptSafe),
      hints: HINTS.script,
    },
    {
      id: "verifier",
      label: OBJECTIVE_LABELS.verifier,
      guide: GUIDES.verifier,
      isDone: serviceReadAfterClosing,
      hints: HINTS.verifier,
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
      id: "proprietaire",
      label: PATH_LABELS.proprietaire,
      category: PATH_CATEGORIES.proprietaire,
      achieved: (ev) => secretsOwnership(ev) === "proprietaire",
    },
    { id: "groupe", label: PATH_LABELS.groupe, category: PATH_CATEGORIES.groupe, achieved: (ev) => secretsOwnership(ev) === "groupe" },
  ],
  debrief: DEBRIEF,
  createWorld: createDroitsWorld,
};
