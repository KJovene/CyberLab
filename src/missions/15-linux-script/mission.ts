import type { GameEvent } from "../../engine/events/eventLog";
import type { MissionDefinition } from "../../engine/game/missionTypes";
import {
  BRIEFING,
  DEBRIEF,
  FLAG,
  GUIDES,
  HINTS,
  HOST_IP,
  LIST_PATH,
  MACHINES,
  OBJECTIVE_LABELS,
  PATH_CATEGORIES,
  PATH_LABELS,
  REPORT_PATH,
  SCRIPT_PATH,
  SUBMIT_GATE,
  SUMMARY,
  TITLE,
} from "./content";
import { createScriptWorld } from "./world";

/** Adresses des 20 machines de la liste : un rapport fait le travail si chacune a reçu un ping. */
const ALL = new Set(MACHINES.map(([, ip]) => ip));

const reportMatched = (e: GameEvent, check: "rapport" | "rapport-script") => e.type === "file_matched" && e.host === HOST_IP && e.path === REPORT_PATH && e.check === check;
const pinged = (e: GameEvent): e is Extract<GameEvent, { type: "ping_sent" }> => e.type === "ping_sent" && ALL.has(e.host);

/** Rapport juste et ce qui l'a écrit. */
interface Report {
  index: number;
  by: "script" | "invite";
  /** Les 20 machines ont reçu un ping (`ping_sent`) : pendant le script qui l'a écrit, ou avant (à l'invite). */
  pinged: boolean;
}

/**
 * Rapports justes de la partie, avec leur auteur (Ruling P7-R33), d'après les événements :
 * - écrit par un script : le monde émet `file_matched` « rapport-script » à la fin d'un script lancé depuis
 *   l'invite quand ce que le script a lui-même écrit dans le fichier (tout, s'il l'a réécrit ; sinon ce qu'il a
 *   ajouté) est un rapport juste. Sa propre redirection (`./verif.sh l > ~/rapport.txt`) compte : la sortie du
 *   script y arrive pendant qu'il tourne. Un nom déjà là, ajouté après sa fin (`echo nom >> rapport.txt`,
 *   `| tee -a`), ou écrit par une autre commande du tube (`| sort > rapport.txt`), non. Les machines qui
 *   reçoivent un ping (`ping_sent`, nmap n'en émet pas) entre le `script_run` du script le plus extérieur et
 *   cet événement sont comptées ;
 * - écrit depuis l'invite : `file_matched` « rapport », contenu juste en fin de ligne, quel qu'en soit l'auteur ;
 * - un rapport « fait le travail » quand les 20 machines ont reçu un ping : pendant le script qui l'a écrit, ou
 *   n'importe quand avant à l'invite (boucle, pings un à un). Un nom deviné ne compte pas.
 */
export function reports(ev: readonly GameEvent[], end = ev.length): Report[] {
  const out: Report[] = [];
  const atPrompt = new Set<string>();
  const stack: number[] = [];
  let during = new Set<string>();
  for (let i = 0; i < end; i++) {
    const e = ev[i];
    if (e.type === "script_run") {
      if (stack.length === 0) during = new Set();
      stack.push(i);
    } else if (e.type === "script_ended") stack.pop();
    else if (pinged(e)) {
      atPrompt.add(e.host);
      if (stack.length > 0) during.add(e.host);
    } else if (reportMatched(e, "rapport-script")) out.push({ index: i, by: "script", pinged: during.size === ALL.size });
    else if (reportMatched(e, "rapport")) out.push({ index: i, by: "invite", pinged: atPrompt.size === ALL.size });
  }
  return out;
}

/** Méthode du premier rapport juste qui a fait le travail, avant la première bonne réponse. */
function method(ev: readonly GameEvent[]): "script" | "invite" | null {
  const captured = ev.findIndex((e) => e.type === "flag_submitted" && e.correct);
  if (captured < 0) return null;
  return reports(ev, captured).find((r) => r.pinged)?.by ?? null;
}

export const linuxScript: MissionDefinition = {
  id: "linux-script",
  order: 15,
  title: TITLE,
  thematique: "linux",
  niveau: 2,
  format: "scenario",
  etiquettes: ["scripts", "bash", "ping", "chmod"],
  xp: 150,
  summary: SUMMARY,
  briefing: BRIEFING,
  scope: [HOST_IP],
  objectives: [
    {
      id: "liste",
      label: OBJECTIVE_LABELS.liste,
      guide: GUIDES.liste,
      isDone: (ev) => ev.some((e) => e.type === "file_read" && e.host === HOST_IP && e.path === LIST_PATH),
      hints: HINTS.liste,
    },
    {
      id: "ping",
      label: OBJECTIVE_LABELS.ping,
      guide: GUIDES.ping,
      isDone: (ev) => ev.some(pinged),
      hints: HINTS.ping,
    },
    {
      // ~/scripts/verif.sh enregistré (onglet Code ou terminal), non vide, avec un ping : le monde le vérifie en fin
      // de ligne (après un enregistrement de l'onglet Code : à la commande suivante).
      id: "script",
      label: OBJECTIVE_LABELS.script,
      guide: GUIDES.script,
      isDone: (ev) => ev.some((e) => e.type === "file_matched" && e.host === HOST_IP && e.path === SCRIPT_PATH && e.check === "script"),
      hints: HINTS.script,
    },
    {
      id: "executable",
      label: OBJECTIVE_LABELS.executable,
      guide: GUIDES.executable,
      isDone: (ev) => ev.some((e) => e.type === "perm_changed" && e.host === HOST_IP && e.path === SCRIPT_PATH && (e.mode & 0o100) !== 0),
      hints: HINTS.executable,
    },
    {
      // Le rapport juste, écrit par un script qui a lui-même testé les machines (pas par une boucle à l'invite).
      id: "rapport",
      label: OBJECTIVE_LABELS.rapport,
      guide: GUIDES.rapport,
      isDone: (ev) => reports(ev).some((r) => r.by === "script" && r.pinged),
      hints: HINTS.rapport,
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
    { id: "script", label: PATH_LABELS.script, category: PATH_CATEGORIES.script, achieved: (ev) => method(ev) === "script" },
    { id: "boucle-invite", label: PATH_LABELS.invite, category: PATH_CATEGORIES.invite, achieved: (ev) => method(ev) === "invite" },
  ],
  debrief: DEBRIEF,
  // Un nom parmi vingt se devinerait (boucle de submit) : réponse recevable une fois un rapport juste écrit après
  // avoir pingué les vingt machines (par un script ou par une boucle à l'invite : les deux chemins).
  submitGate: (ev) => (reports(ev).some((r) => r.pinged) ? null : SUBMIT_GATE),
  createWorld: createScriptWorld,
};
