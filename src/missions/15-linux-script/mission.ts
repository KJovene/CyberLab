import type { GameEvent } from "../../engine/events/eventLog";
import type { MissionDefinition } from "../../engine/game/missionTypes";
import {
  BRIEFING,
  DEBRIEF,
  DOWN,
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
  SCRIPTS_DIR,
  SUMMARY,
  TITLE,
} from "./content";
import { createScriptWorld } from "./world";

/** Adresses des machines qui répondent (19) : un rapport fait le travail s'il les a toutes testées. */
const REACHABLE = new Set(MACHINES.filter(([name]) => name !== DOWN).map(([, ip]) => ip));
const ALL = new Set(MACHINES.map(([, ip]) => ip));

const isScriptFile = (path: string) => path.startsWith(`${SCRIPTS_DIR}/`) && path.endsWith(".sh");
const reportWrite = (e: GameEvent | undefined) => (e?.type === "file_created" || e?.type === "file_modified") && e.host === HOST_IP && e.path === REPORT_PATH;
const reportMatched = (e: GameEvent) => e.type === "file_matched" && e.host === HOST_IP && e.path === REPORT_PATH && e.check === "rapport";

/** Rapport juste (vu par le monde en fin de ligne) et ce qui l'a écrit. */
interface Report {
  index: number;
  by: "script" | "invite";
  /** Toutes les machines qui répondent ont été testées : par le script lui-même, ou avant (à l'invite). */
  pinged: boolean;
}

/**
 * Rapports justes de la partie, avec leur auteur, d'après les événements :
 * - un script s'ouvre par `script_run` et se ferme par `script_ended` (les scripts s'imbriquent : on suit le
 *   plus extérieur) ; les machines qui ont répondu au ping (`host_discovered`) pendant ce temps sont comptées ;
 * - le rapport vient de la dernière écriture du fichier (`> ~/rapport.txt`, `>>`, `tee`, `cp`…) avant que le
 *   monde le voie juste (`file_matched`, en fin de ligne). Écrit pendant un script : par ce script. Écrit par
 *   une redirection ouverte pour lancer un script (`./verif.sh liste > ~/rapport.txt` : écriture, `command_run`,
 *   lecture du script, `script_run`), ou par la commande qui reçoit sa sortie juste après sa fin
 *   (`./verif.sh liste | tee ~/rapport.txt`) : par ce script aussi. Sinon : depuis l'invite.
 * - un rapport « fait le travail » quand les 19 machines qui répondent ont été testées : pendant le script qui
 *   l'a écrit, ou n'importe quand avant à l'invite (boucle, pings un à un, nmap). Un nom deviné ne compte pas.
 */
export function reports(ev: readonly GameEvent[], end = ev.length): Report[] {
  // Premier passage : machines testées pendant chaque script le plus extérieur (indice de son script_run).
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
      if (open !== undefined) closes.set(i, open);
    } else if (e.type === "host_discovered" && stack.length > 0 && REACHABLE.has(e.host)) during.get(stack[0])!.add(e.host);
  }
  const out: Report[] = [];
  const pinged = new Set<string>();
  const open: number[] = [];
  let last: { by: "script"; start: number } | { by: "invite" } | null = null;
  for (let i = 0; i < end; i++) {
    const e = ev[i];
    if (e.type === "script_run") open.push(i);
    else if (e.type === "script_ended") open.pop();
    else if (e.type === "host_discovered" && REACHABLE.has(e.host)) pinged.add(e.host);
    else if (reportWrite(e)) {
      if (open.length > 0) last = { by: "script", start: open[0] };
      else if (ev[i + 1]?.type === "command_run" && ev[i + 2]?.type === "file_read" && ev[i + 3]?.type === "script_run") last = { by: "script", start: i + 3 };
      else {
        let j = i - 1;
        while (j >= 0 && ev[j].type === "command_run") j--;
        const outer = j >= 0 && ev[j].type === "script_ended" ? closes.get(j) : undefined;
        // Seul un script lancé depuis l'invite (pas un script imbriqué) a sa propre fenêtre de pings.
        last = outer !== undefined && during.has(outer) ? { by: "script", start: outer } : { by: "invite" };
      }
    } else if (reportMatched(e) && last !== null) {
      out.push({
        index: i,
        by: last.by,
        pinged: last.by === "script" ? (during.get(last.start)?.size ?? 0) === REACHABLE.size : pinged.size === REACHABLE.size,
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
      isDone: (ev) => ev.some((e) => e.type === "host_discovered" && ALL.has(e.host)),
      hints: HINTS.ping,
    },
    {
      // Un script bash enregistré dans ~/scripts : onglet Code (file-write) ou terminal.
      id: "script",
      label: OBJECTIVE_LABELS.script,
      guide: GUIDES.script,
      isDone: (ev) => ev.some((e) => (e.type === "file_created" || e.type === "file_modified") && e.host === HOST_IP && isScriptFile(e.path)),
      hints: HINTS.script,
    },
    {
      id: "executable",
      label: OBJECTIVE_LABELS.executable,
      guide: GUIDES.executable,
      isDone: (ev) => ev.some((e) => e.type === "perm_changed" && e.host === HOST_IP && isScriptFile(e.path) && (e.mode & 0o100) !== 0),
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
  createWorld: createScriptWorld,
};
