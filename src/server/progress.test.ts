import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { RunAction } from "@/engine/game/runActions";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import { missions } from "@/missions";
import { createTestDb } from "./db/client";
import { missionProgress, user } from "./db/schema";
import { clearRun, getDashboard, getRun, ReplayBudgetError, RunActionsSchema, saveRun } from "./progress";

let t: ReturnType<typeof createTestDb>;
const NOW = new Date("2026-12-08T10:00:00Z");
const A = "user-a";
const B = "user-b";

const cmd = (line: string): RunAction => ({ type: "cmd", line });
const hint: RunAction = { type: "hint" };
const SOLUTION: RunAction[] = [
  cmd("cat mission.txt"),
  cmd("nmap 10.10.0.10"),
  cmd("curl http://10.10.0.10/"),
  cmd('curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login'),
  cmd("submit CYBERLAB{premier_contact_reussi}"),
];

function addUser(id: string) {
  t.db.insert(user).values({ id, name: id, email: `${id}@x.fr`, username: id }).run();
}
const progressRow = (uid: string) =>
  t.db.select().from(missionProgress).where(eq(missionProgress.userId, uid)).get();

beforeEach(() => {
  t = createTestDb();
  addUser(A);
  addUser(B);
});
afterEach(() => t.close());

describe("saveRun / getRun / clearRun", () => {
  it("enregistre une partie en cours et la restitue", async () => {
    const actions = SOLUTION.slice(0, 2);
    const r = await saveRun(t.db, A, "initiation", actions, NOW);
    expect(r).toMatchObject({ done: 2, total: 5, captured: false, hintsUsed: 0, xpEarned: 0 });
    expect(await getRun(t.db, A, "initiation")).toEqual({ actions, startedAt: NOW.toISOString() });
    expect(progressRow(A)).toBeUndefined();
  });

  it("conserve la date de début lors d'une nouvelle sauvegarde", async () => {
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW);
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 2), new Date("2026-12-09T10:00:00Z"));
    expect((await getRun(t.db, A, "initiation"))?.startedAt).toBe(NOW.toISOString());
  });

  it("calcule l'XP : meilleure partie conservée", async () => {
    const withHint = await saveRun(t.db, A, "initiation", [hint, ...SOLUTION], NOW);
    expect(withHint).toMatchObject({ done: 5, total: 5, captured: true, hintsUsed: 1, xpEarned: 90 });
    expect(progressRow(A)?.bestBaseXp).toBe(90);
    expect(progressRow(A)?.pathsFound).toBe('["commentaire-html"]');

    const clean = await saveRun(t.db, A, "initiation", SOLUTION, NOW);
    expect(clean.xpEarned).toBe(100);
    expect(progressRow(A)?.bestBaseXp).toBe(100);

    const worse = await saveRun(t.db, A, "initiation", [hint, hint, hint, ...SOLUTION], NOW);
    expect(worse).toMatchObject({ captured: true, hintsUsed: 3, xpEarned: 100 });
    expect(progressRow(A)?.bestBaseXp).toBe(100);
  });

  it("une partie recommencée non capturée ne retire rien", async () => {
    await saveRun(t.db, A, "initiation", SOLUTION, NOW);
    const r = await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW);
    expect(r).toMatchObject({ captured: false, xpEarned: 100 });
    expect(progressRow(A)?.bestBaseXp).toBe(100);
  });

  it("clearRun est idempotent et conserve la progression", async () => {
    await saveRun(t.db, A, "initiation", SOLUTION, NOW);
    await clearRun(t.db, A, "initiation");
    await clearRun(t.db, A, "initiation");
    expect(await getRun(t.db, A, "initiation")).toBeNull();
    expect(progressRow(A)?.bestBaseXp).toBe(100);
  });

  it("isole les utilisateurs", async () => {
    await saveRun(t.db, A, "initiation", SOLUTION, NOW);
    expect(await getRun(t.db, B, "initiation")).toBeNull();
    await clearRun(t.db, B, "initiation");
    expect(await getRun(t.db, A, "initiation")).not.toBeNull();
    expect((await getDashboard(t.db, B)).totalXp).toBe(0);
    expect((await getDashboard(t.db, A)).totalXp).toBe(100);
  });

  it("rejoue 2000 scans -p- en moins d'une seconde", async () => {
    const heavy = Array.from({ length: 2000 }, () => cmd("nmap -p- 10.10.0.0/24"));
    const t0 = performance.now();
    const r = await saveRun(t.db, A, "initiation", heavy, NOW);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(r).toMatchObject({ captured: false });
  });

  it("dépassement du budget de rejeu : ReplayBudgetError, rien n'est enregistré", async () => {
    await expect(saveRun(t.db, A, "initiation", SOLUTION, NOW, undefined, -1)).rejects.toBeInstanceOf(ReplayBudgetError);
    expect(await getRun(t.db, A, "initiation")).toBeNull();
  });

  it("une seule action coûteuse est interrompue par le budget (dans la commande)", async () => {
    const many = (f: string, n: number) => Array(n).fill(f).join(" ");
    const actions = [
      cmd(`echo ${"x".repeat(480)} > b`),
      cmd(`cat ${many("b", 60)} > c`),
      cmd(`cat ${many("c", 8)} > d`),
      cmd(`cat ${many("d", 5)} | base64${" | base64".repeat(54)}`),
    ];
    const t0 = performance.now();
    await expect(saveRun(t.db, A, "initiation", actions, NOW, undefined, 100)).rejects.toBeInstanceOf(ReplayBudgetError);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it("refuse une mission inconnue", async () => {
    await expect(saveRun(t.db, A, "inconnue", [], NOW)).rejects.toThrow();
  });
});

describe("RunActionsSchema", () => {
  it("valide les actions et les limites", () => {
    expect(RunActionsSchema.safeParse([cmd("ls"), hint]).success).toBe(true);
    expect(RunActionsSchema.safeParse([{ type: "autre" }]).success).toBe(false);
    expect(RunActionsSchema.safeParse([cmd("a".repeat(501))]).success).toBe(false);
    expect(RunActionsSchema.safeParse([cmd("a".repeat(500))]).success).toBe(true);
    expect(RunActionsSchema.safeParse(Array.from({ length: 2001 }, () => hint)).success).toBe(false);
  });
});

describe("getDashboard", () => {
  const fake: MissionDefinition = {
    ...missions[0],
    id: "suite",
    order: 2,
    title: "Suite",
    requires: ["initiation"],
  };
  const list = [...missions, fake];

  it("calcule états, déblocage et XP", async () => {
    let d = await getDashboard(t.db, A, list);
    expect(d.totalXp).toBe(0);
    expect(d.rank.current.id).toBe("recrue");
    expect(d.missions.map((m) => [m.id, m.unlocked, m.state, m.run])).toEqual([
      ["initiation", true, "nouvelle", null],
      ["suite", false, "nouvelle", null],
    ]);

    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 2), NOW);
    d = await getDashboard(t.db, A, list);
    expect(d.missions[0]).toMatchObject({ state: "en-cours", run: { done: 2, total: 5, captured: false }, xp: 0 });

    await saveRun(t.db, A, "initiation", SOLUTION, NOW);
    d = await getDashboard(t.db, A, list);
    expect(d.missions[0]).toMatchObject({ state: "terminee", xp: 100, completedAt: NOW.toISOString() });
    expect(d.missions[1].unlocked).toBe(true);
    expect(d.totalXp).toBe(100);

    await clearRun(t.db, A, "initiation");
    d = await getDashboard(t.db, A, list);
    expect(d.missions[0]).toMatchObject({ state: "terminee", run: null });
  });
});
