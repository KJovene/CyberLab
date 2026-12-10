import { EventLog } from "../events/eventLog";
import { connect, sendHttp } from "../net/netCalls";
import { parseQuery } from "../services/http";
import { ReplayBudgetError } from "../shell/budget";
import { readText } from "../world/readText";
import type { HttpResponse, World } from "../world/types";
import { VfsError } from "../world/vfs";
import type { FixEdit, FixTest, MissionDefinition } from "./missionTypes";

/** Résultat d'un test de correction, tel qu'affiché au joueur. */
export interface FixResult {
  id: string;
  label: string;
  category: string;
  passed: boolean;
  detail?: string;
}

/**
 * Rapport d'une vérification. `validated` : toutes les attaques sont bloquées et tous les tests
 * fonctionnels passent (les renforcements ne comptent que pour le bonus). `refused` n'est posé que par
 * `MissionRun.checkFix` quand la vérification n'a pas eu lieu (listes vides) : message à afficher.
 */
export interface FixReport {
  validated: boolean;
  attacks: FixResult[];
  functional: FixResult[];
  hardening: FixResult[];
  refused?: string;
}

/** Dépendances de `checkFix` (le moteur SQL injecté s'y ajoutera pour les missions qui en ont besoin). */
export interface FixDeps {
  /** Budget du rejeu serveur : consulté avant chaque test. */
  shouldStop?: () => boolean;
}

/**
 * Horloge des mondes de vérification : fixe (pas l'horloge simulée de la partie), le rapport ne dépend
 * jamais de l'heure ni du nombre d'actions de la partie.
 */
export const FIX_CLOCK = () => new Date("2026-01-01T00:00:00Z");

/** Messages des actions de correction refusées (sans effet ni journal). */
export const FIX_REFUSED = {
  noCorrection: "Cette mission n'a pas de phase de correction.",
  notCaptured: "La correction s'ouvre une fois le flag capturé.",
  scriptRunning: "Un script est en cours d'exécution : attends sa fin ou arrête-le (Ctrl+C).",
  notEditable: "Ce fichier ne fait pas partie de la correction.",
  tooLarge: "Fichier trop volumineux (100 000 octets au maximum).",
  logFull: "Trop de modifications dans cette partie : recommence la mission pour repartir de zéro.",
} as const;

const TEST_FAILED = "Ce test n'a pas pu s'exécuter avec ta correction.";

const fileKey = (host: string, path: string) => `${host}\n${path}`;

/** Un fichier corrigeable vidé (ou ne contenant que des blancs) est supprimé du serveur. */
export const isDeletion = (content: string) => content.trim() === "";

/**
 * Monde neuf (horloge fixe) où les modifications des fichiers corrigeables ont été écrites ; un fichier
 * vidé est supprimé (`isDeletion`), comme le ferait `rm` sur le serveur.
 */
function fixWorld(def: MissionDefinition, edits: readonly FixEdit[]): World {
  const correction = def.correction!;
  const allowed = new Set(correction.files.map((f) => fileKey(f.host, f.path)));
  // Dernière version de chaque fichier ; les autres modifications sont ignorées.
  const latest = new Map<string, FixEdit>();
  for (const e of edits) if (allowed.has(fileKey(e.host, e.path))) latest.set(fileKey(e.host, e.path), e);
  const world = def.createWorld(FIX_CLOCK);
  for (const e of latest.values()) {
    const host = world.hosts.find((h) => h.ip === e.host);
    if (!host) continue;
    try {
      if (isDeletion(e.content)) {
        if (host.vfs.stat(e.path) === "file") host.vfs.remove(e.path);
        continue;
      }
      host.vfs.mkdirp(e.path.replace(/\/[^/]*$/, "") || "/");
      host.vfs.write(e.path, e.content);
    } catch (err) {
      // Fichier impossible à écrire (capacité de l'hôte) : laissé tel quel.
      if (!(err instanceof VfsError)) throw err;
    }
  }
  return world;
}

function runTests(def: MissionDefinition, edits: readonly FixEdit[], tests: readonly FixTest[], deps: FixDeps): FixResult[] {
  return tests.map((t) => {
    if (deps.shouldStop?.()) throw new ReplayBudgetError();
    // Un monde par test : une attaque (verrouillage, fichier modifié…) ne fausse pas le test suivant.
    const world = fixWorld(def, edits);
    let outcome: { passed: boolean; detail?: string };
    try {
      outcome = t.check(world, new EventLog(), deps.shouldStop);
    } catch (err) {
      if (err instanceof ReplayBudgetError) throw err;
      outcome = { passed: false, detail: TEST_FAILED };
    }
    return {
      id: t.id,
      label: t.label,
      category: t.category,
      passed: outcome.passed === true,
      ...(outcome.detail === undefined ? {} : { detail: outcome.detail }),
    };
  });
}

/**
 * Vérifie une correction : chaque test (attaques, fonctionnels, renforcements) s'exécute sur un monde
 * neuf de la mission, à horloge fixe, où les fichiers modifiés de `correction.files` ont été écrits
 * (dernière version de chaque fichier ; tout autre fichier est ignoré). Déterministe : mêmes
 * modifications → même rapport. Lève une erreur si la mission n'a pas de correction.
 */
export function checkFix(def: MissionDefinition, edits: readonly FixEdit[], deps: FixDeps = {}): FixReport {
  const correction = def.correction;
  if (!correction) throw new Error(`La mission ${def.id} n'a pas de phase de correction.`);
  const attacks = runTests(def, edits, correction.attacks, deps);
  const functional = runTests(def, edits, correction.functional, deps);
  const hardening = runTests(def, edits, correction.hardening, deps);
  const validated = attacks.every((r) => r.passed) && functional.every((r) => r.passed);
  return { validated, attacks, functional, hardening };
}

/** Contenu d'origine des fichiers corrigeables (`""` pour un fichier absent du monde de départ). */
export function fixOriginals(def: MissionDefinition): FixEdit[] {
  const correction = def.correction;
  if (!correction) return [];
  const world = def.createWorld(FIX_CLOCK);
  return correction.files.map((f) => {
    const host = world.hosts.find((h) => h.ip === f.host);
    return { host: f.host, path: f.path, content: (host && readText(host, f.path)) ?? "" };
  });
}

/**
 * Requête HTTP d'un test de correction, par le même chemin que `curl` et les scripts (`connect` puis
 * `sendHttp`, événement `http_request` compris). `path` peut porter une chaîne de requête. `null` si la
 * connexion échoue ou si le service du port ne parle pas HTTP.
 */
export function fixHttp(
  world: World,
  events: EventLog,
  host: string,
  req: { method?: string; path: string; port?: number; headers?: Record<string, string>; body?: string },
): HttpResponse | null {
  const conn = connect(world, host, req.port ?? 80);
  if (!conn.ok || !conn.service.handleHttp) return null;
  const q = req.path.indexOf("?");
  return sendHttp(world, events, conn.host, conn.service, {
    method: req.method ?? "GET",
    path: q === -1 ? req.path : req.path.slice(0, q),
    query: q === -1 ? {} : parseQuery(req.path.slice(q + 1)),
    headers: req.headers ?? {},
    body: req.body ?? "",
  });
}
