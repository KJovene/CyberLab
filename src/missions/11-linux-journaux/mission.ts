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
  RANKING_PATH,
  SUBMIT_GATE,
  SUMMARY,
  TICKET_PATH,
  TITLE,
} from "./content";
import { createJournauxWorld } from "./world";

/** Contenu du fichier lu sur le serveur, par n'importe quelle commande (cat, less, tail, grep, awk, sort…). */
const read = (path: string) => (e: GameEvent) => e.type === "file_read" && e.host === HOST_IP && e.path === path;

/**
 * Filiation des fichiers écrits par le joueur à partir du journal : génération 1 pour un fichier tiré
 * directement d'auth.log (`grep … auth.log | … > f`, `cp auth.log f`), 2 pour un fichier tiré d'un fichier
 * de génération 1, etc. Une écriture vient de la dernière lecture de fichier qui la précède (dans un tube, la
 * lecture du premier maillon) ; une redirection `> f` crée son fichier juste avant le `command_run` de sa
 * commande, dont la lecture suit (`awk … echecs.txt > f`) et l'emporte si elle vient du journal. Une écriture sans lecture d'un fichier du
 * journal (echo x > f) efface la filiation ; une suppression aussi. Heuristique assumée : un fichier écrit
 * juste après une lecture du journal, sur une autre ligne, passe pour en être tiré.
 *
 * `onWrite` reçoit chaque écriture avec sa génération (`undefined` : sans lien avec le journal).
 */
function lineage(ev: readonly GameEvent[], onWrite: (path: string, gen: number | undefined, index: number) => void): void {
  const gen = new Map<string, number>([[AUTH_LOG, 0]]);
  let lastRead: string | undefined;
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.type === "file_read" && e.host === HOST_IP) lastRead = e.path;
    else if (e.type === "file_deleted" && e.host === HOST_IP) gen.delete(e.path);
    else if ((e.type === "file_created" || e.type === "file_modified") && e.host === HOST_IP && e.path !== AUTH_LOG) {
      // Redirection ouverte avant sa commande : la lecture qui suit le command_run est sa source, si elle vient
      // du journal (sinon, deux command_run identiques fusionnés peuvent masquer la frontière de commande :
      // on garde la lecture précédente, celle du premier maillon du tube).
      const after = ev[i + 2];
      const next = ev[i + 1]?.type === "command_run" && after?.type === "file_read" && after.host === HOST_IP && after.path !== e.path ? gen.get(after.path) : undefined;
      const g = next ?? (lastRead === undefined ? undefined : gen.get(lastRead));
      if (g === undefined) gen.delete(e.path);
      else gen.set(e.path, g + 1);
      onWrite(e.path, g === undefined ? undefined : g + 1, i);
    }
  }
}

/** Le classement enregistré a le bon contenu (vérifié par le monde à la fin de la ligne, P7-R28). */
const rankingMatched = (e: GameEvent) => e.type === "file_matched" && e.host === HOST_IP && e.path === RANKING_PATH && e.check === "classement";

/**
 * Méthode du joueur, d'après la filiation de ~/classement.txt à la première fois que son contenu est juste
 * (avant la première bonne réponse) : tiré du journal en un seul tube (génération 1), ou d'un fichier
 * intermédiaire lui-même tiré du journal (génération 2 ou plus). Les deux s'excluent et ne changent plus
 * après la capture. La réponse n'est recevable qu'une fois un classement juste enregistré (P7-R31) ; un
 * classement dont la filiation est inconnue ne donne aucun chemin.
 */
function approach(ev: readonly GameEvent[]): "tube" | "fichier" | null {
  const captured = ev.findIndex((e) => e.type === "flag_submitted" && e.correct);
  if (captured < 0) return null;
  const matched = ev.findIndex(rankingMatched);
  if (matched < 0 || matched > captured) return null;
  let last: number | undefined;
  lineage(ev.slice(0, matched), (path, gen) => {
    if (path === RANKING_PATH) last = gen;
  });
  return last === undefined ? null : last === 1 ? "tube" : "fichier";
}

/** L'inventaire consulté après le journal : la vérification de l'adresse trouvée. */
function inventoryChecked(ev: readonly GameEvent[]): boolean {
  const log = ev.findIndex(read(AUTH_LOG));
  return log >= 0 && ev.slice(log + 1).some(read(INVENTORY_PATH));
}

export const linuxJournaux: MissionDefinition = {
  id: "linux-journaux",
  order: 11,
  title: TITLE,
  thematique: "linux",
  niveau: 2,
  format: "scenario",
  etiquettes: ["journaux", "force-brute", "tubes", "extraction-donnees", "grep", "awk", "sort"],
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
      id: "classement",
      label: OBJECTIVE_LABELS.classement,
      guide: GUIDES.classement,
      isDone: (ev) => ev.some(rankingMatched),
      hints: HINTS.classement,
    },
    {
      id: "inventaire",
      label: OBJECTIVE_LABELS.inventaire,
      guide: GUIDES.inventaire,
      isDone: inventoryChecked,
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
  // Une adresse parmi une dizaine se devinerait (boucle de submit) : réponse recevable une fois le classement fait.
  submitGate: (ev) => (ev.some(rankingMatched) ? null : SUBMIT_GATE),
  createWorld: createJournauxWorld,
};
