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

type FileEvent = Extract<GameEvent, { type: "file_read" | "file_created" | "file_modified" | "file_deleted" }>;
const isFileEvent = (e: GameEvent): e is FileEvent =>
  (e.type === "file_read" || e.type === "file_created" || e.type === "file_modified" || e.type === "file_deleted") && e.host === HOST_IP;

/**
 * Chemins où se trouve encore le contenu de l'export, d'après les événements (les `command_run` séparent
 * les commandes ; une redirection `> f` crée son fichier juste avant le `command_run` de sa commande) :
 * - déplacé (`mv`) : chaque fichier ou dossier supprimé par mv est recréé par le premier fichier créé après
 *   sa suppression (sa nouvelle racine) ; l'export suit, au même chemin relatif ;
 * - copié : une lecture de l'export suivie d'une écriture (`cp`, `cp -r`, `tee`), ou la lecture qui ouvre
 *   une commande dont la redirection vient de créer un fichier (`cat export > x`) ;
 * - supprimé (`rm`, `find -delete`) : il disparaît ; une copie réécrite par autre chose (`echo > copie`) aussi.
 * Un contenu passé par un tube (`cat export | tee x`, `head export | sort > x`) n'est pas suivi.
 */
export function exportCopies(ev: readonly GameEvent[]): Set<string> {
  const copies = new Set([BIG_EXPORT_PATH]);
  const isWrite = (e: GameEvent | undefined): e is Extract<FileEvent, { type: "file_created" | "file_modified" }> =>
    e !== undefined && (e.type === "file_created" || e.type === "file_modified") && e.host === HOST_IP;
  let command = "";
  let start = 0;
  // mv en cours : dernière racine supprimée, et nouveaux chemins attendus des copies qu'elle contenait.
  let movedRoot: string | null = null;
  let pendingMoves: string[] = [];
  const expected = new Set<string>();
  // Écriture d'une copie qui suit sa lecture (cp) : à ne pas prendre pour une réécriture.
  const copying = new Set<string>();
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.type === "command_run") {
      command = e.name;
      start = i;
      movedRoot = null;
      pendingMoves = [];
      continue;
    }
    if (!isFileEvent(e)) continue;
    if (e.type === "file_read") {
      if (!copies.has(e.path)) continue;
      const next = ev[i + 1];
      // `cat export > x` : [création de x][command_run cat][lecture de l'export].
      const before = ev[i - 2];
      if (command === "cp" && isWrite(next) && next.path !== e.path) copying.add(next.path);
      else if (i === start + 1 && isWrite(before) && before.path !== e.path) copies.add(before.path);
    } else if (e.type === "file_deleted") {
      for (const p of [...copies]) {
        if (p !== e.path && !p.startsWith(`${e.path}/`)) continue;
        copies.delete(p);
        if (command === "mv") pendingMoves.push(p);
      }
      if (command === "mv") movedRoot = e.path;
    } else if (isWrite(e)) {
      if (command === "mv" && movedRoot !== null) {
        // Première création après une suppression : la nouvelle place de cette racine.
        for (const p of pendingMoves) if (p === movedRoot || p.startsWith(`${movedRoot}/`)) expected.add(e.path + p.slice(movedRoot.length));
        pendingMoves = pendingMoves.filter((p) => p !== movedRoot && !p.startsWith(`${movedRoot}/`));
        movedRoot = null;
      }
      if (copying.delete(e.path) || expected.delete(e.path)) copies.add(e.path);
      // Une copie réécrite par autre chose (echo x > copie) ne contient plus l'export.
      else copies.delete(e.path);
    }
  }
  return copies;
}

/** Premier des deux fichiers du code ouvert par le joueur (le chemin qu'il a suivi), ou `null`. */
function firstCodeFile(ev: readonly GameEvent[]): string | null {
  const first = ev.find((e) => read(HIDDEN_CODE_PATH)(e) || read(LAST_NOTE_PATH)(e));
  return first?.type === "file_read" ? first.path : null;
}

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
      // rm, find -delete, find -exec rm… et aucune copie restante (un mv ou un cp ne fait que la déplacer).
      id: "gros-fichier",
      label: OBJECTIVE_LABELS.grosFichier,
      guide: GUIDES.grosFichier,
      isDone: (ev) => exportCopies(ev).size === 0,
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
  // Le code est écrit dans deux fichiers : le premier que le joueur a ouvert dit comment il l'a trouvé (une
  // fouille complète, grep -r, n'en donne qu'un : celui qu'elle lit d'abord).
  paths: [
    { id: "par-nom", label: PATH_LABELS.parNom, category: PATH_CATEGORIES.parNom, achieved: (ev) => firstCodeFile(ev) === HIDDEN_CODE_PATH },
    { id: "par-date", label: PATH_LABELS.parDate, category: PATH_CATEGORIES.parDate, achieved: (ev) => firstCodeFile(ev) === LAST_NOTE_PATH },
  ],
  debrief: DEBRIEF,
  createWorld: createReperesWorld,
};
