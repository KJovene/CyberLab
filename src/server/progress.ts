import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  maxMissionXp,
  mergeCapturedRun,
  progressXp,
  rankFor,
  type MissionProgress,
} from "@/engine/game/scoring";
import { ReplayBudgetError } from "@/engine/game/missionRun";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import {
  isBashScriptPath,
  MAX_FIX_CONTENT_BYTES,
  MAX_FIX_HOST_LENGTH,
  MAX_FIX_PATH_LENGTH,
  fileWriteBytes,
  MAX_RUN_FILE_BYTES,
  MAX_RUN_FIX_CHARS,
  MAX_RUN_SCRIPT_CHARS,
  MAX_SCRIPT_OUTPUT,
  MAX_SCRIPT_PATH_LENGTH,
  scriptPathLang,
  type RunAction,
  type RunActionType,
  type SavedAction,
  utf8Bytes,
} from "@/engine/game/runActions";
import { isValidNetCall, MAX_RUN_SCRIPT_CALLS, MAX_SCRIPT_CALLS, type NetCall } from "@/engine/net/types";
import { MAX_ACTIONS, MAX_COMMAND_LENGTH } from "@/lib/limits";
import { missions as registry } from "@/missions";
import type { Db } from "./db/client";
import { missionProgress, missionRuns } from "./db/schema";
import { replayInWorker } from "./replay/pool";
import { REPLAY_BUDGET_MS, type Replayer } from "./replay/replay";

export { ReplayBudgetError, REPLAY_BUDGET_MS };

/**
 * La partie a été recommencée (supprimée, voire recréée) pendant le rejeu de cette sauvegarde : rien n'est
 * écrit (l'enregistrer ressusciterait la partie effacée). Le navigateur qui l'envoyait n'est plus à jour.
 */
export class RunRestartedError extends Error {
  constructor() {
    super("Partie recommencée pendant le rejeu.");
    this.name = "RunRestartedError";
  }
}

export { MAX_ACTIONS, MAX_COMMAND_LENGTH };

/** Taille maximale (octets UTF-8 du JSON) d'une action de type inconnu acceptée et conservée telle quelle. */
export const MAX_FOREIGN_ACTION_BYTES = 2048;
const MAX_ACTION_TYPE_LENGTH = 64;

/**
 * Schéma de chaque type connu, avec ses limites. Le type mappé impose un schéma par membre de
 * `RunAction` (un type ajouté au moteur sans schéma ne compile pas) et la forme exacte de chacun.
 */
const ACTION_SCHEMAS = {
  cmd: z.object({ type: z.literal("cmd"), line: z.string().max(MAX_COMMAND_LENGTH) }),
  hint: z.object({ type: z.literal("hint") }),
  // Ctrl+C pendant un programme interactif (ssh…), rejoué par `session.interrupt()`.
  interrupt: z.object({ type: z.literal("interrupt") }),
  // Script bash de l'onglet Code écrit dans ~/scripts de la machine du joueur (même règle que le moteur).
  "file-write": z
    .object({
      type: z.literal("file-write"),
      path: z.string().max(MAX_SCRIPT_PATH_LENGTH),
      content: z.string().max(MAX_FIX_CONTENT_BYTES),
    })
    .refine((a) => isBashScriptPath(a.path), "chemin de script invalide")
    .refine((a) => utf8Bytes(a.content) <= MAX_FIX_CONTENT_BYTES, "fichier trop volumineux"),
  // Phase de correction : le moteur n'accepte que les fichiers déclarés par la mission (les autres sont
  // écartés au rejeu) ; la vérification rejoue des tests TypeScript, jamais de code du joueur.
  "fix-edit": z
    .object({
      type: z.literal("fix-edit"),
      host: z.string().max(MAX_FIX_HOST_LENGTH),
      path: z.string().max(MAX_FIX_PATH_LENGTH),
      content: z.string().max(MAX_FIX_CONTENT_BYTES),
    })
    .refine((a) => utf8Bytes(a.content) <= MAX_FIX_CONTENT_BYTES, "fichier trop volumineux"),
  "fix-check": z.object({ type: z.literal("fix-check") }),
  "fix-reveal": z.object({ type: z.literal("fix-reveal") }),
  // Appels réseau rejoués par le moteur (le code du script n'est jamais envoyé ni exécuté ici).
  script: z
    .object({
      type: z.literal("script"),
      lang: z.enum(["python", "js"]),
      file: z.string().max(MAX_SCRIPT_PATH_LENGTH),
      // Même règle que le moteur avant d'enregistrer un appel : forme exacte, port, taille.
      calls: z.array(z.custom<NetCall>(isValidNetCall, "appel réseau invalide")).max(MAX_SCRIPT_CALLS),
      stdout: z.string().max(MAX_SCRIPT_OUTPUT),
      stderr: z.string().max(MAX_SCRIPT_OUTPUT),
      exitCode: z.number().int().min(0).max(255),
    })
    .refine((a) => scriptPathLang(a.file) === a.lang, "chemin de script invalide"),
} satisfies { [K in RunActionType]: z.ZodType<Extract<RunAction, { type: K }>> };

type ActionSchema = (typeof ACTION_SCHEMAS)[RunActionType];

/**
 * Poids maximal de chaque type connu dans le corps d'une sauvegarde (octets UTF-8 de son JSON, virgule
 * comprise), déclaré à côté de son schéma : `perAction` borne chaque action du type, `perRun` l'ensemble
 * des actions du type dans une partie. Le type mappé impose une entrée à tout type ajouté au moteur ;
 * `MAX_RUN_BODY_BYTES` en est déduit.
 */
export const ACTION_MAX_BYTES = {
  // `{"type":"cmd","line":"…"}` : une unité UTF-16 pèse au pire 6 octets en JSON (contrôle échappé en
  // `\u00XX` ; un caractère non ASCII pèse au plus 3 octets par unité), plus l'enveloppe.
  cmd: { perAction: MAX_COMMAND_LENGTH * 6 + 64 },
  hint: { perAction: 64 },
  interrupt: { perAction: 64 },
  // Actions `file-write` d'une partie : bornées directement en octets UTF-8 de leur JSON (virgule comprise).
  "file-write": { perRun: MAX_RUN_FILE_BYTES },
  // JSON cumulé des actions `fix-edit` d'une partie : `MAX_RUN_FIX_CHARS` unités, 3 octets au plus chacune.
  "fix-edit": { perRun: 3 * MAX_RUN_FIX_CHARS },
  "fix-check": { perAction: 64 },
  "fix-reveal": { perAction: 64 },
  // JSON cumulé des actions `script` d'une partie : `MAX_RUN_SCRIPT_CHARS` unités, 3 octets au plus chacune.
  script: { perRun: 3 * MAX_RUN_SCRIPT_CHARS },
} satisfies { [K in RunActionType]: { perAction: number } | { perRun: number } };

/** Enveloppe du corps (`{"actions":[…]}`), avec de la marge. */
const RUN_BODY_ENVELOPE_BYTES = 1024;

const maxBytes = Object.values(ACTION_MAX_BYTES) as ({ perAction: number } | { perRun: number })[];

/**
 * Plafond du corps d'une sauvegarde, en octets : `MAX_ACTIONS` actions au poids de la plus lourde
 * (`perAction`, ou une action de type inconnu), plus les plafonds `perRun`, plus l'enveloppe.
 * Les limites par action et par partie restent vérifiées par le schéma.
 */
export const MAX_RUN_BODY_BYTES =
  MAX_ACTIONS * Math.max(MAX_FOREIGN_ACTION_BYTES + 1, ...maxBytes.map((b) => ("perAction" in b ? b.perAction : 0))) +
  maxBytes.reduce((n, b) => n + ("perRun" in b ? b.perRun : 0), 0) +
  RUN_BODY_ENVELOPE_BYTES;

const KNOWN_TYPES: ReadonlySet<string> = new Set(Object.keys(ACTION_SCHEMAS));

// Construit depuis ACTION_SCHEMAS : un type ajouté au moteur ne peut pas manquer à l'union.
export const RunActionSchema = z.discriminatedUnion(
  "type",
  Object.values(ACTION_SCHEMAS) as [ActionSchema, ...ActionSchema[]],
) satisfies z.ZodType<RunAction>;

/**
 * Action d'un type inconnu de cette version (envoyée par un client plus récent, ou relue d'une
 * sauvegarde) : conservée telle quelle, sans effet au rejeu, dans une limite de taille.
 */
const ForeignActionSchema = z
  .looseObject({ type: z.string().min(1).max(MAX_ACTION_TYPE_LENGTH) })
  .refine((a) => !KNOWN_TYPES.has(a.type), "type connu mal formé")
  .refine((a) => Buffer.byteLength(JSON.stringify(a)) <= MAX_FOREIGN_ACTION_BYTES, "action trop volumineuse");

type ScriptAction = Extract<RunAction, { type: "script" }>;
const isScript = (a: SavedAction): a is ScriptAction => a.type === "script";
const isFileWrite = (a: SavedAction): a is Extract<RunAction, { type: "file-write" }> => a.type === "file-write";
const jsonChars = (actions: readonly SavedAction[], type: RunActionType) =>
  actions.filter((a) => a.type === type).reduce((n, a) => n + JSON.stringify(a).length, 0);

/**
 * Actions d'une partie : seules données acceptées du client (le reste est rejoué par le moteur).
 * Pour toute la partie : au plus `MAX_RUN_SCRIPT_CALLS` appels réseau, `MAX_RUN_SCRIPT_CHARS`
 * caractères de JSON d'actions `script`, `MAX_RUN_FIX_CHARS` d'actions `fix-edit` et `MAX_RUN_FILE_BYTES`
 * octets d'actions `file-write` (mêmes bornes que `MissionRun`).
 */
export const RunActionsSchema = z
  .array(z.union([RunActionSchema, ForeignActionSchema]))
  .max(MAX_ACTIONS)
  .refine(
    (actions) => actions.filter(isScript).reduce((n, a) => n + a.calls.length, 0) <= MAX_RUN_SCRIPT_CALLS,
    `au plus ${MAX_RUN_SCRIPT_CALLS} appels réseau par partie`,
  )
  .refine((actions) => jsonChars(actions, "script") <= MAX_RUN_SCRIPT_CHARS, "journal des scripts trop volumineux")
  .refine((actions) => jsonChars(actions, "fix-edit") <= MAX_RUN_FIX_CHARS, "journal des corrections trop volumineux")
  .refine(
    (actions) => actions.filter(isFileWrite).reduce((n, a) => n + fileWriteBytes(a), 0) <= MAX_RUN_FILE_BYTES,
    "journal des fichiers trop volumineux",
  ) satisfies z.ZodType<
  SavedAction[]
>;

/** Version du format de `mission_runs.actions` écrite par ce code. */
export const RUN_SCHEMA_VERSION = 1;

export type SavedRunState = {
  done: number;
  total: number;
  captured: boolean;
  hintsUsed: number;
  /** XP totale de la mission après cette sauvegarde. */
  xpEarned: number;
  /**
   * Date de début enregistrée de la partie (ISO 8601) : celle du rejeu. Si elle diffère de la sienne, le
   * navigateur rejoue sa partie avec elle (date refusée, partie recréée entre-temps par un autre onglet…).
   */
  startedAt: string;
};

export type DashboardMission = {
  id: string;
  title: string;
  thematique: MissionDefinition["thematique"];
  niveau: MissionDefinition["niveau"];
  format: MissionDefinition["format"];
  etiquettes: MissionDefinition["etiquettes"];
  summary: string;
  order: number;
  state: "nouvelle" | "en-cours" | "terminee";
  run: { done: number; total: number; captured: boolean } | null;
  /** Dernière mise à jour de la partie conservée (ms depuis l'époque Unix), `null` sans partie. */
  updatedAt: number | null;
  completedAt: string | null;
  xp: number;
  /** XP maximale de la mission (partie sans indice, tous les chemins, correction et renforcements). */
  maxXp: number;
  /** Chemins vers le flag trouvés (encore définis par la mission) sur le nombre de chemins de la mission. */
  paths: { found: number; total: number };
  /** Correction de la faille : validée, à faire, ou `null` (mission sans phase de correction). */
  fix: "validee" | "a-faire" | null;
};

export type Dashboard = {
  totalXp: number;
  rank: ReturnType<typeof rankFor>;
  missions: DashboardMission[];
  /** XP maximale des missions actuelles (un rang au-delà n'est pas encore atteignable). */
  maxXp: number;
};

/** Bornes d'une date de début de partie envoyée par le navigateur (de 2000-01-01 inclus à 2100-01-01 exclu). */
export const STARTED_AT_MIN = new Date("2000-01-01T00:00:00Z");
export const STARTED_AT_MAX = new Date("2100-01-01T00:00:00Z");

/**
 * Date de début d'une partie neuve : celle du navigateur (départ de son horloge simulée), acceptée telle
 * quelle si elle est valide et dans les bornes — même une horloge système déréglée, pour que le navigateur
 * et le serveur jouent la même partie (le contenu du monde, voire la capture, peut dépendre de l'heure
 * affichée par le jeu du shell : `curl -sI … | grep "…:01 GMT" && …`). Sinon l'heure du serveur ; le
 * navigateur reçoit la date retenue dans la réponse et rejoue sa partie avec elle.
 */
function acceptedStart(requested: Date | null | undefined, now: Date): Date {
  const t = requested?.getTime();
  if (t === undefined || !Number.isFinite(t)) return now;
  return t >= STARTED_AT_MIN.getTime() && t < STARTED_AT_MAX.getTime() ? new Date(t) : now;
}

function parseList(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

type ProgressRow = typeof missionProgress.$inferSelect;

/** Progression enregistrée (chemins tels qu'enregistrés, filtrés au calcul de l'XP). */
function progressOf(row: ProgressRow | undefined): MissionProgress | null {
  if (!row) return null;
  return {
    bestBaseXp: row.bestBaseXp,
    pathsFound: parseList(row.pathsFound),
    fixValidated: row.fixValidated,
    fixRevealedBeforeValidation: row.fixRevealedBeforeValidation,
    hardeningCount: row.hardeningCount,
  };
}

/** Chemins trouvés enregistrés, limités à ceux que la mission définit encore. */
function knownPaths(def: MissionDefinition, p: MissionProgress | null): string[] {
  const known = new Set(def.paths.map((x) => x.id));
  return p ? p.pathsFound.filter((id) => known.has(id)) : [];
}

/** XP acquise sur une mission (même calcul que le débrief : `progressXp`). */
function xpOf(def: MissionDefinition, row: ProgressRow | undefined): number {
  return progressXp(def, progressOf(row));
}

/** Missions réussies au moins une fois par l'utilisateur. */
export function getCompletedIds(db: Db, userId: string): Set<string> {
  const rows = db.select({ id: missionProgress.missionId }).from(missionProgress).where(eq(missionProgress.userId, userId)).all();
  return new Set(rows.map((r) => r.id));
}

/**
 * Progression de l'utilisateur sur une mission, toutes parties réussies confondues (fusion enregistrée
 * par `saveRun`), chemins limités à ceux que la mission définit encore ; `null` si jamais réussie. Le
 * débrief en déduit les chemins trouvés (même après « Rejouer ») et l'XP de la mission.
 */
export function getProgress(db: Db, userId: string, def: MissionDefinition): MissionProgress | null {
  const row = db
    .select()
    .from(missionProgress)
    .where(and(eq(missionProgress.userId, userId), eq(missionProgress.missionId, def.id)))
    .get();
  const p = progressOf(row);
  return p && { ...p, pathsFound: knownPaths(def, p) };
}

const runKey = (userId: string, missionId: string) => and(eq(missionRuns.userId, userId), eq(missionRuns.missionId, missionId));

/**
 * Rejoue les actions avec le moteur (dans un processus de rejeu, voir `replay/pool.ts`), enregistre la partie
 * et, si capturée, la progression.
 *
 * `startedAt` : date de début envoyée par le navigateur, retenue à la première sauvegarde de la partie
 * (voir `acceptedStart`) puis jamais remplacée. Le rejeu part de la date enregistrée, renvoyée dans le
 * résultat : le navigateur rejoue sa partie avec elle si elle diffère de la sienne.
 */
export async function saveRun(
  db: Db,
  userId: string,
  missionId: string,
  actions: readonly SavedAction[],
  now: Date,
  opts: {
    startedAt?: Date | null;
    list?: readonly MissionDefinition[];
    budgetMs?: number;
    /**
     * Rejeu des actions. Production : `replayInWorker` (processus de rejeu borné en mémoire et en temps,
     * jamais dans le processus du serveur). Tests avec des missions de test (`list`) : `replayInProcess(list)`.
     */
    replay?: Replayer;
  } = {},
): Promise<SavedRunState> {
  const { list = registry, budgetMs, replay = replayInWorker } = opts;
  const def = list.find((m) => m.id === missionId);
  if (!def) throw new Error(`Mission inconnue : ${missionId}`);

  const stored = db.select({ startedAt: missionRuns.startedAt }).from(missionRuns).where(runKey(userId, missionId)).get();
  const startedAt = stored?.startedAt ?? acceptedStart(opts.startedAt, now);

  // Refus du rejeu (budget, mémoire, délai, file pleine) : l'erreur remonte, rien n'est écrit. Le rejeu est
  // asynchrone (processus de rejeu) : la partie peut changer pendant l'attente, voir la transaction.
  const { done, total, captured, hintsUsed, paths, fix } = await replay({
    missionId,
    actions,
    startedAt: startedAt.toISOString(),
    budgetMs,
  });

  return db.transaction((tx) => {
    // Relue dans la transaction : la partie doit être celle d'avant le rejeu (ni supprimée par « Recommencer »
    // pendant l'attente, ni recréée avec une autre date) ; la date enregistrée n'est jamais remplacée.
    const existing = tx.select({ startedAt: missionRuns.startedAt }).from(missionRuns).where(runKey(userId, missionId)).get();
    if ((existing?.startedAt.getTime() ?? null) !== (stored?.startedAt.getTime() ?? null)) throw new RunRestartedError();
    const kept = existing?.startedAt ?? startedAt;
    const values = {
      actions: JSON.stringify(actions),
      schemaVersion: RUN_SCHEMA_VERSION,
      done,
      total,
      captured,
      hintsUsed,
      updatedAt: now,
    };
    tx.insert(missionRuns)
      .values({ userId, missionId, startedAt: kept, ...values })
      .onConflictDoUpdate({ target: [missionRuns.userId, missionRuns.missionId], set: values })
      .run();

    let row = tx
      .select()
      .from(missionProgress)
      .where(and(eq(missionProgress.userId, userId), eq(missionProgress.missionId, missionId)))
      .get();
    if (captured) {
      const merged = mergeCapturedRun(def.xp, progressOf(row), { hintsUsed, paths, fix });
      const set = { ...merged, pathsFound: JSON.stringify(merged.pathsFound) };
      tx.insert(missionProgress)
        .values({ userId, missionId, firstCompletedAt: now, ...set })
        .onConflictDoUpdate({ target: [missionProgress.userId, missionProgress.missionId], set })
        .run();
      row = tx
        .select()
        .from(missionProgress)
        .where(and(eq(missionProgress.userId, userId), eq(missionProgress.missionId, missionId)))
        .get();
    }
    return { done, total, captured, hintsUsed, xpEarned: xpOf(def, row), startedAt: kept.toISOString() };
  });
}

/** Partie sauvegardée ; `readable: false` si elle ne peut pas être relue (elle n'est alors jamais écrasée d'office). */
export type SavedRun =
  | { readable: true; actions: SavedAction[]; startedAt: string }
  | { readable: false; startedAt: string };

const isTypedObject = (x: unknown): x is SavedAction =>
  typeof x === "object" && x !== null && !Array.isArray(x) && typeof (x as { type?: unknown }).type === "string";

/**
 * Relecture tolérante : chaque élément `{ type, ... }` est gardé tel quel (type inconnu ou commande
 * plus longue que la limite actuelle compris) ; le moteur rejoue les actions connues et ignore les autres.
 * `null` si le JSON, sa forme ou sa version sont illisibles.
 */
export function parseStoredActions(json: string, schemaVersion: number): SavedAction[] | null {
  if (schemaVersion !== RUN_SCHEMA_VERSION) return null;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  return Array.isArray(value) && value.every(isTypedObject) ? value : null;
}

export async function getRun(db: Db, userId: string, missionId: string): Promise<SavedRun | null> {
  const row = db
    .select()
    .from(missionRuns)
    .where(and(eq(missionRuns.userId, userId), eq(missionRuns.missionId, missionId)))
    .get();
  if (!row) return null;
  const startedAt = row.startedAt.toISOString();
  const actions = parseStoredActions(row.actions, row.schemaVersion);
  if (actions === null) {
    console.error(
      `[cyberlab] Partie sauvegardée illisible (mission ${missionId}, utilisateur ${userId}, format v${row.schemaVersion}).`,
    );
    return { readable: false, startedAt };
  }
  return { readable: true, actions, startedAt };
}

/** Supprime la partie en cours ; la progression acquise est conservée. Idempotent. */
export async function clearRun(db: Db, userId: string, missionId: string): Promise<void> {
  db.delete(missionRuns)
    .where(and(eq(missionRuns.userId, userId), eq(missionRuns.missionId, missionId)))
    .run();
}

export async function getDashboard(
  db: Db,
  userId: string,
  list: readonly MissionDefinition[] = registry,
): Promise<Dashboard> {
  const runs = new Map(
    db.select().from(missionRuns).where(eq(missionRuns.userId, userId)).all().map((r) => [r.missionId, r]),
  );
  const progress = new Map(
    db.select().from(missionProgress).where(eq(missionProgress.userId, userId)).all().map((r) => [r.missionId, r]),
  );

  const rows = [...list]
    .sort((a, b) => a.order - b.order)
    .map((def): DashboardMission => {
      const r = runs.get(def.id);
      const p = progress.get(def.id);
      const record = progressOf(p);
      return {
        id: def.id,
        title: def.title,
        thematique: def.thematique,
        niveau: def.niveau,
        format: def.format,
        etiquettes: [...def.etiquettes],
        summary: def.summary,
        order: def.order,
        state: p ? "terminee" : r ? "en-cours" : "nouvelle",
        run: r ? { done: r.done, total: r.total, captured: r.captured } : null,
        updatedAt: r ? r.updatedAt.getTime() : null,
        completedAt: p ? p.firstCompletedAt.toISOString() : null,
        xp: progressXp(def, record),
        maxXp: maxMissionXp(def),
        paths: { found: knownPaths(def, record).length, total: def.paths.length },
        fix: def.correction ? (p?.fixValidated ? "validee" : "a-faire") : null,
      };
    });
  const totalXp = rows.reduce((s, m) => s + m.xp, 0);
  const maxXp = rows.reduce((s, m) => s + m.maxXp, 0);
  return { totalXp, rank: rankFor(totalXp), missions: rows, maxXp };
}
