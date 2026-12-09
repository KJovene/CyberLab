import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { isUnlocked, missionXp, rankFor, runBaseXp } from "@/engine/game/scoring";
import { MissionRun, ReplayBudgetError } from "@/engine/game/missionRun";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import type { RunAction } from "@/engine/game/runActions";
import { MAX_ACTIONS, MAX_COMMAND_LENGTH } from "@/lib/limits";
import { missions as registry } from "@/missions";
import type { Db } from "./db/client";
import { missionProgress, missionRuns } from "./db/schema";

export { ReplayBudgetError };

/** Durée maximale du rejeu serveur d'une sauvegarde. */
export const REPLAY_BUDGET_MS = 3000;

export { MAX_ACTIONS, MAX_COMMAND_LENGTH };

/** Actions d'une partie : seules données acceptées du client (le reste est rejoué par le moteur). */
export const RunActionsSchema = z
  .array(
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("cmd"), line: z.string().max(MAX_COMMAND_LENGTH) }),
      z.object({ type: z.literal("hint") }),
    ]),
  )
  .max(MAX_ACTIONS);

export type SavedRunState = {
  done: number;
  total: number;
  captured: boolean;
  hintsUsed: number;
  /** XP totale de la mission après cette sauvegarde. */
  xpEarned: number;
};

export type DashboardMission = {
  id: string;
  title: string;
  domain: MissionDefinition["domain"];
  difficulty: MissionDefinition["difficulty"];
  summary: string;
  order: number;
  unlocked: boolean;
  state: "nouvelle" | "en-cours" | "terminee";
  run: { done: number; total: number; captured: boolean } | null;
  completedAt: string | null;
  xp: number;
};

export type Dashboard = {
  totalXp: number;
  rank: ReturnType<typeof rankFor>;
  missions: DashboardMission[];
};

// Horloge fixe : le rejeu serveur ne dépend pas de l'heure.
const REPLAY_CLOCK = () => new Date("2026-01-01T00:00:00Z");

function parseList(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

type ProgressRow = typeof missionProgress.$inferSelect;

function xpOf(def: MissionDefinition, row: ProgressRow | undefined): number {
  if (!row) return 0;
  return missionXp({
    base: def.xp,
    bestBaseXp: row.bestBaseXp,
    pathsFound: parseList(row.pathsFound).length,
    fixValidated: false,
  });
}

/** Missions réussies au moins une fois par l'utilisateur. */
export function getCompletedIds(db: Db, userId: string): Set<string> {
  const rows = db.select({ id: missionProgress.missionId }).from(missionProgress).where(eq(missionProgress.userId, userId)).all();
  return new Set(rows.map((r) => r.id));
}

export function isMissionUnlocked(db: Db, userId: string, def: MissionDefinition): boolean {
  return isUnlocked(def, getCompletedIds(db, userId));
}

/** Rejoue les actions avec le moteur, enregistre la partie et, si capturée, la progression. */
export async function saveRun(
  db: Db,
  userId: string,
  missionId: string,
  actions: RunAction[],
  now: Date,
  list: readonly MissionDefinition[] = registry,
  budgetMs: number = REPLAY_BUDGET_MS,
): Promise<SavedRunState> {
  const def = list.find((m) => m.id === missionId);
  if (!def) throw new Error(`Mission inconnue : ${missionId}`);

  const deadline = Date.now() + budgetMs;
  const run = MissionRun.restore(def, actions, {
    clock: REPLAY_CLOCK,
    keepTranscript: false,
    shouldStop: () => Date.now() > deadline,
  });
  const { done, total, captured } = run.progress();
  const hintsUsed = run.hintsUsed();
  const paths = run.pathsAchieved();

  return db.transaction((tx) => {
    const existing = tx
      .select({ startedAt: missionRuns.startedAt })
      .from(missionRuns)
      .where(and(eq(missionRuns.userId, userId), eq(missionRuns.missionId, missionId)))
      .get();
    const values = {
      actions: JSON.stringify(actions),
      done,
      total,
      captured,
      hintsUsed,
      updatedAt: now,
    };
    tx.insert(missionRuns)
      .values({ userId, missionId, startedAt: existing?.startedAt ?? now, ...values })
      .onConflictDoUpdate({ target: [missionRuns.userId, missionRuns.missionId], set: values })
      .run();

    let row = tx
      .select()
      .from(missionProgress)
      .where(and(eq(missionProgress.userId, userId), eq(missionProgress.missionId, missionId)))
      .get();
    if (captured) {
      const bestBaseXp = Math.max(row?.bestBaseXp ?? 0, runBaseXp(def.xp, hintsUsed));
      const pathsFound = JSON.stringify([...new Set([...parseList(row?.pathsFound ?? "[]"), ...paths])]);
      tx.insert(missionProgress)
        .values({ userId, missionId, firstCompletedAt: now, bestBaseXp, pathsFound })
        .onConflictDoUpdate({ target: [missionProgress.userId, missionProgress.missionId], set: { bestBaseXp, pathsFound } })
        .run();
      row = tx
        .select()
        .from(missionProgress)
        .where(and(eq(missionProgress.userId, userId), eq(missionProgress.missionId, missionId)))
        .get();
    }
    return { done, total, captured, hintsUsed, xpEarned: xpOf(def, row) };
  });
}

export async function getRun(
  db: Db,
  userId: string,
  missionId: string,
): Promise<{ actions: RunAction[]; startedAt: string } | null> {
  const row = db
    .select()
    .from(missionRuns)
    .where(and(eq(missionRuns.userId, userId), eq(missionRuns.missionId, missionId)))
    .get();
  if (!row) return null;
  const parsed = RunActionsSchema.safeParse(safeJson(row.actions));
  return { actions: parsed.success ? parsed.data : [], startedAt: row.startedAt.toISOString() };
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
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
  const completed = new Set(progress.keys());

  const rows = [...list]
    .sort((a, b) => a.order - b.order)
    .map((def): DashboardMission => {
      const r = runs.get(def.id);
      const p = progress.get(def.id);
      return {
        id: def.id,
        title: def.title,
        domain: def.domain,
        difficulty: def.difficulty,
        summary: def.summary,
        order: def.order,
        unlocked: isUnlocked(def, completed),
        state: p ? "terminee" : r ? "en-cours" : "nouvelle",
        run: r ? { done: r.done, total: r.total, captured: r.captured } : null,
        completedAt: p ? p.firstCompletedAt.toISOString() : null,
        xp: xpOf(def, p),
      };
    });
  const totalXp = rows.reduce((s, m) => s + m.xp, 0);
  return { totalXp, rank: rankFor(totalXp), missions: rows };
}
