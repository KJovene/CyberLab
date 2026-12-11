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

const reportWrite = (e: GameEvent | undefined) => (e?.type === "file_created" || e?.type === "file_modified") && e.host === HOST_IP && e.path === REPORT_PATH;
const reportMatched = (e: GameEvent) => e.type === "file_matched" && e.host === HOST_IP && e.path === REPORT_PATH && e.check === "rapport";
const pinged = (e: GameEvent): e is Extract<GameEvent, { type: "ping_sent" }> => e.type === "ping_sent" && ALL.has(e.host);

/** Rapport juste (vu par le monde en fin de ligne) et ce qui l'a écrit. */
interface Report {
  index: number;
  by: "script" | "invite";
  /** Les 20 machines ont reçu un ping (`ping_sent`) : pendant le script qui l'a écrit, ou avant (à l'invite). */
  pinged: boolean;
}

/**
 * Rapports justes de la partie, avec leur auteur, d'après les événements :
 * - un script s'ouvre par `script_run` et se ferme par `script_ended` (les scripts s'imbriquent : on suit le
 *   plus extérieur) ; les machines qui reçoivent un ping (`ping_sent`, nmap n'en émet pas) pendant ce temps sont
 *   comptées ;
 * - le rapport vient de la dernière écriture du fichier (`>`, `>>`, `tee`, `cp`…) avant que le monde le voie
 *   juste (`file_matched`, en fin de ligne). Il est du script seulement s'il a été écrit pendant que le script
 *   était ouvert, par lui ou par la redirection de sa propre commande (`./verif.sh l > ~/rapport.txt` :
 *   écriture, `command_run`, lecture du script, `script_run`), ou par la commande qui reçoit sa sortie dans
 *   le même tube, aussitôt après sa fin (`./verif.sh l | tee ~/rapport.txt` : `script_ended`, `command_run`,
 *   écriture, rien d'autre entre). Toute autre écriture vient de l'invite : un nom tapé après le script, sur la
 *   même ligne ou la suivante (`echo nom > rapport.txt` : l'écriture précède sa commande), une copie d'un fichier
 *   écrit par le script, un `| sort > rapport.txt`.
 * - un rapport « fait le travail » quand les 20 machines ont reçu un ping : pendant le script qui l'a écrit, ou
 *   n'importe quand avant à l'invite (boucle, pings un à un). Un nom deviné ne compte pas.
 */
export function reports(ev: readonly GameEvent[], end = ev.length): Report[] {
  // Premier passage : machines pinguées pendant chaque script le plus extérieur (indice de son script_run).
  const during = new Map<number, Set<string>>();
  const closes = new Map<number, number>();
  const stack: number[] = [];
  for (let i = 0; i < end; i++) {
    const e = ev[i];
    if (e.type === "script_run") {
      stack.push(i);
      if (stack.length === 1) during.set(i, new Set());
    } else if (e.type === "script_ended") {
      const open = stack.pop();
      if (open !== undefined && stack.length === 0) closes.set(i, open);
    } else if (pinged(e) && stack.length > 0) during.get(stack[0])!.add(e.host);
  }
  const out: Report[] = [];
  const atPrompt = new Set<string>();
  const open: number[] = [];
  let last: { by: "script"; start: number } | { by: "invite" } | null = null;
  for (let i = 0; i < end; i++) {
    const e = ev[i];
    if (e.type === "script_run") open.push(i);
    else if (e.type === "script_ended") open.pop();
    else if (pinged(e)) atPrompt.add(e.host);
    else if (reportWrite(e)) {
      if (open.length > 0) last = { by: "script", start: open[0] };
      else if (ev[i + 1]?.type === "command_run" && ev[i + 2]?.type === "file_read" && ev[i + 3]?.type === "script_run") last = { by: "script", start: i + 3 };
      else if (ev[i - 1]?.type === "command_run" && ev[i - 2]?.type === "script_ended" && closes.has(i - 2)) last = { by: "script", start: closes.get(i - 2)! };
      else last = { by: "invite" };
    } else if (reportMatched(e) && last !== null) {
      out.push({
        index: i,
        by: last.by,
        pinged: last.by === "script" ? (during.get(last.start)?.size ?? 0) === ALL.size : atPrompt.size === ALL.size,
      });
    }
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
  domain: "linux",
  difficulty: 2,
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
