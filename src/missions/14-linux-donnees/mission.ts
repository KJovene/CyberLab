import type { GameEvent } from "../../engine/events/eventLog";
import type { MissionDefinition } from "../../engine/game/missionTypes";
import {
  BRIEFING,
  CORRUPTED,
  CORRUPTED_PATH,
  DEBRIEF,
  DEPOT_DIR,
  DEPOT_IP,
  DOWNLOADS,
  FLAG,
  GUIDES,
  HINTS,
  HOST_IP,
  LIST_PATH,
  NAS_DIR,
  OBJECTIVE_LABELS,
  PACKAGE,
  PATH_CATEGORIES,
  PATH_LABELS,
  REPORT_PATH,
  SUBMIT_GATE,
  SUBMIT_GATE_BLIND,
  SUMMARY,
  TICKET_PATH,
  TITLE,
} from "./content";
import { createDonneesWorld } from "./world";

const matched = (path: string, check: string) => (e: GameEvent) => e.type === "file_matched" && e.host === HOST_IP && e.path === path && e.check === check;
const FILES = new Set(PACKAGE.map((name) => `${DOWNLOADS}/${name}`));

/**
 * Fichiers de la livraison abîmés, d'après l'état final de chaque ligne (`file_matched`, P7-R28) : au départ le
 * seul fichier abîmé ; un fichier redevenu intact (« intact ») en sort, un fichier réécrit autrement (« abime » :
 * sa version de l'indice B par exemple) ou disparu y entre. Un fichier déplacé puis remis tel quel sur la même
 * ligne n'a pas changé. `onRepaired` est appelé à chaque fois que la livraison redevient entièrement intacte.
 */
function damaged(ev: readonly GameEvent[], end: number, onRepaired?: (i: number) => void): Set<string> {
  const broken = new Set([CORRUPTED_PATH]);
  for (let i = 0; i < end; i++) {
    const e = ev[i];
    if (e.type === "file_matched" && e.host === HOST_IP && FILES.has(e.path)) {
      const had = broken.size;
      if (e.check === "intact") broken.delete(e.path);
      else if (e.check === "abime") broken.add(e.path);
      if (had > 0 && broken.size === 0) onRepaired?.(i);
    }
  }
  return broken;
}

const untilCapture = (ev: readonly GameEvent[]) => {
  const captured = ev.findIndex((e) => e.type === "flag_submitted" && e.correct);
  return captured < 0 ? ev.length : captured;
};

/**
 * Livraison vérifiée : un compte rendu de `sha256sum -c` qui montre le fichier abîmé (toujours), ou tout « OK »
 * alors que la livraison était réellement intacte à ce moment (vérification refaite après la réparation ; pas
 * des fichiers périmés vérifiés avec la liste de l'indice B), avant la capture.
 */
function verified(ev: readonly GameEvent[]): boolean {
  const end = untilCapture(ev);
  // Un seul passage : l'état de la livraison est suivi en même temps que les comptes rendus.
  const broken = new Set([CORRUPTED_PATH]);
  for (let i = 0; i < end; i++) {
    const e = ev[i];
    if (e.type !== "file_matched" || e.host !== HOST_IP) continue;
    if (FILES.has(e.path)) {
      if (e.check === "intact") broken.delete(e.path);
      else if (e.check === "abime") broken.add(e.path);
    } else if (e.path === REPORT_PATH && (e.check === "verification" || (e.check === "verification-ok" && broken.size === 0))) return true;
  }
  return false;
}

/**
 * Le fichier abîmé a été identifié (Ruling P7-R34) : un compte rendu de `sha256sum -c` qui le montre « FAILED »
 * existe avant que la livraison redevienne intacte pour la première fois, ou à la même fin de ligne (les
 * surveillances d'une même ligne se suivent). Une livraison réparée à l'aveugle (tout retéléchargé, puis
 * vérifié tout « OK ») ne dit plus quel fichier était abîmé.
 */
function identified(ev: readonly GameEvent[]): boolean {
  const broken = new Set([CORRUPTED_PATH]);
  let repairedAt = -1;
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.type !== "file_matched" || e.host !== HOST_IP) {
      if (repairedAt >= 0) return false;
      continue;
    }
    if (e.path === REPORT_PATH && e.check === "verification") return true;
    if (repairedAt >= 0 || !FILES.has(e.path)) continue;
    if (e.check === "intact") broken.delete(e.path);
    else if (e.check === "abime") broken.add(e.path);
    if (broken.size === 0) repairedAt = i;
  }
  return false;
}

/** Réponse de `submit` tant que la réponse n'est pas recevable (P7-R31, P7-R34), la même pour tout nom. */
function gate(ev: readonly GameEvent[]): string | null {
  if (!verified(ev) || damaged(ev, ev.length).size > 0) return SUBMIT_GATE;
  return identified(ev) ? null : SUBMIT_GATE_BLIND;
}

type Origin = "depot" | "nas" | "autre";

/** Le fichier abîmé téléchargé depuis le dépôt (réponse 200 du serveur du bureau d'études). */
const fromDepot = (e: GameEvent | undefined) =>
  e?.type === "http_request" && e.host === DEPOT_IP && e.path === `${DEPOT_DIR}${CORRUPTED}` && e.status === 200;

/**
 * Provenance du contenu de chaque fichier écrit sur le poste, d'après les événements (même méthode que la
 * filiation de la mission « Les journaux du serveur ») : les fichiers de la sauvegarde viennent du NAS ; une
 * écriture tient son contenu
 * - de la copie qui la suit (`cp source f` : `file_copied`) ;
 * - de la lecture ou du téléchargement de sa commande, quand c'est une redirection ouverte juste avant
 *   (`cat source > f`, `curl adresse > f` : écriture, `command_run`, puis lecture ou requête) ;
 * - sinon du dernier événement qui la précède (`curl … | tee f`, `mv source f` : suppression de la source).
 * Le dépôt compte seulement pour le fichier abîmé lui-même (son adresse). Toute autre écriture vaut « autre ».
 *
 * Renvoie la provenance du contenu du fichier abîmé d'après les événements antérieurs à `end`.
 */
export function repairOrigin(ev: readonly GameEvent[], end: number): Origin {
  const origin = new Map<string, Origin>();
  const of = (path: string): Origin => origin.get(path) ?? (path.startsWith(`${NAS_DIR}/`) ? "nas" : "autre");
  const source = (e: GameEvent | undefined): Origin | undefined => {
    if (fromDepot(e)) return "depot";
    if ((e?.type === "file_read" || e?.type === "file_deleted") && e.host === HOST_IP) return of(e.path);
    return undefined;
  };
  for (let i = 0; i < end; i++) {
    const e = ev[i];
    if ((e.type !== "file_created" && e.type !== "file_modified") || e.host !== HOST_IP) continue;
    const next = ev[i + 1];
    let from: Origin | undefined;
    if (next?.type === "file_copied" && next.host === HOST_IP && next.to === e.path) from = of(next.from);
    else if (next?.type === "command_run") from = source(ev[i + 2]);
    if (from === undefined) {
      let j = i - 1;
      while (j >= 0 && ev[j].type === "command_run") j--;
      from = source(ev[j]);
    }
    origin.set(e.path, from ?? "autre");
  }
  return of(CORRUPTED_PATH);
}

/**
 * Source de la réparation : provenance du fichier abîmé la première fois que toute la livraison est intacte,
 * avant la première bonne réponse (la réponse n'est recevable qu'une fois la livraison réparée, P7-R31).
 */
function repairPath(ev: readonly GameEvent[]): "depot" | "nas" | null {
  const captured = ev.findIndex((e) => e.type === "flag_submitted" && e.correct);
  if (captured < 0) return null;
  let first = -1;
  damaged(ev, captured, (i) => {
    if (first < 0) first = i;
  });
  if (first < 0) return null;
  const o = repairOrigin(ev, first);
  return o === "depot" || o === "nas" ? o : null;
}

export const linuxDonnees: MissionDefinition = {
  id: "linux-donnees",
  order: 14,
  title: TITLE,
  thematique: "linux",
  niveau: 2,
  format: "scenario",
  etiquettes: ["integrite", "sauvegardes", "extraction-donnees", "tubes", "sha256sum", "grep", "awk", "sed"],
  xp: 120,
  summary: SUMMARY,
  briefing: BRIEFING,
  scope: [HOST_IP],
  objectives: [
    {
      id: "ticket",
      label: OBJECTIVE_LABELS.ticket,
      guide: GUIDES.ticket,
      isDone: (ev) => ev.some((e) => e.type === "file_read" && e.host === HOST_IP && e.path === TICKET_PATH),
      hints: HINTS.ticket,
    },
    {
      // Le compte rendu enregistré a le contenu d'un sha256sum -c complet de la livraison (vérifié par le monde).
      id: "verifier",
      label: OBJECTIVE_LABELS.verifier,
      guide: GUIDES.verifier,
      isDone: verified,
      hints: HINTS.verifier,
    },
    {
      id: "reparer",
      label: OBJECTIVE_LABELS.reparer,
      guide: GUIDES.reparer,
      // Toute la livraison intacte (et non seulement le fichier abîmé), d'après les événements jusqu'à la capture.
      isDone: (ev) => damaged(ev, untilCapture(ev)).size === 0,
      hints: HINTS.reparer,
    },
    {
      id: "liste",
      label: OBJECTIVE_LABELS.liste,
      guide: GUIDES.liste,
      isDone: (ev) => ev.some(matched(LIST_PATH, "liste")),
      hints: HINTS.liste,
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
    { id: "depot", label: PATH_LABELS.depot, category: PATH_CATEGORIES.depot, achieved: (ev) => repairPath(ev) === "depot" },
    { id: "sauvegarde", label: PATH_LABELS.sauvegarde, category: PATH_CATEGORIES.sauvegarde, achieved: (ev) => repairPath(ev) === "nas" },
  ],
  debrief: DEBRIEF,
  // Un nom parmi huit se devinerait (boucle de submit) : réponse recevable une fois le fichier abîmé identifié par
  // sha256sum -c, puis la livraison réparée et vérifiée.
  submitGate: gate,
  createWorld: createDonneesWorld,
};
