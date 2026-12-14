import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectQuick } from "@/engine/testing/timing";
import { eq } from "drizzle-orm";
import { MAX_FIX_CONTENT_BYTES, MAX_RUN_FILE_BYTES, MAX_RUN_FIX_CHARS, MAX_RUN_SCRIPT_CHARS, type RunAction } from "@/engine/game/runActions";
import { makeTestWorld } from "@/engine/testing/fixtures";
import { FIX_SECRET, FIX_TARGET, GOOD_FIX, makeFixMission, REFERENCE_FIX, SITE_CONF } from "@/engine/testing/fixMission";
import { MAX_NET_CALL_CHARS, type NetCall } from "@/engine/net/types";
import { MAX_ACTIONS, MAX_COMMAND_LENGTH } from "@/lib/limits";
import { MAX_HISTORY_LINE } from "@/engine/shell/limits";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import { maxMissionXp, progressXp } from "@/engine/game/scoring";
import { MissionRun } from "@/engine/game/missionRun";
import { missions } from "@/missions";
import { createTestDb } from "./db/client";
import { replayInProcess, type Replayer } from "./replay/replay";
import { getReplayPool, ReplayAbortedError, ReplayBusyError } from "./replay/pool";
import { cmd, EXAMPLE_RUNS, hint, INITIATION_SOLUTION } from "./testing/exampleRuns";
import { missionProgress, missionRuns, user } from "./db/schema";
import {
  ACTION_MAX_BYTES,
  clearRun,
  getCompletedIds,
  getDashboard,
  getProgress,
  getRun,
  MAX_FOREIGN_ACTION_BYTES,
  MAX_RUN_BODY_BYTES,
  ReplayBudgetError,
  RunActionsSchema,
  RunRestartedError,
  saveRun,
  STARTED_AT_MAX,
  STARTED_AT_MIN,
} from "./progress";

let t: ReturnType<typeof createTestDb>;
const NOW = new Date("2026-12-08T10:00:00Z");
const A = "user-a";
const B = "user-b";

const SOLUTION = INITIATION_SOLUTION;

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
    expect(await getRun(t.db, A, "initiation")).toEqual({ readable: true, actions, startedAt: NOW.toISOString() });
    expect(progressRow(A)).toBeUndefined();
    expect(t.client.prepare("select schema_version v from mission_runs").get()).toEqual({ v: 1 });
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
    expectQuick(performance.now() - t0, 1000);
    expect(r).toMatchObject({ captured: false });
  });

  it("dépassement du budget de rejeu : ReplayBudgetError, rien n'est enregistré", async () => {
    await expect(saveRun(t.db, A, "initiation", SOLUTION, NOW, { budgetMs: -1 })).rejects.toBeInstanceOf(ReplayBudgetError);
    expect(await getRun(t.db, A, "initiation")).toBeNull();
  });

  it("une seule action coûteuse est interrompue par le budget (dans la commande)", async () => {
    // Une chaîne de base64 sur 1 Mio s'arrête désormais d'elle-même (travail de la ligne, Task 6) :
    // l'action coûteuse est un grep à DFA coûteux, peu cher en travail mais long en temps.
    let x = 123456789;
    const rnd = () => {
      x ^= x << 13;
      x >>>= 0;
      x ^= x >>> 17;
      x ^= x << 5;
      x >>>= 0;
      return x;
    };
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const actions = [cmd("echo > nl")];
    const parts: string[] = [];
    for (let b = 1; b <= 32; b++) {
      actions.push(cmd(`echo -n ${Array.from({ length: 480 }, () => A[rnd() % 62]).join("")} > r${b}`));
      parts.push(`r${b}`);
      if (b % 4 === 0) parts.push("nl");
    }
    actions.push(cmd(`cat ${parts.join(" ")} > L`), cmd(`cat ${Array(16).fill("L").join(" ")} > G`));
    actions.push(cmd(`grep -E '[A-Za-z](\\B*.){49}[^A-Za-z0-9]' G G G G`));
    const t0 = performance.now();
    await expect(saveRun(t.db, A, "initiation", actions, NOW, { budgetMs: 100 })).rejects.toBeInstanceOf(ReplayBudgetError);
    expectQuick(performance.now() - t0, 1000);
  });

  it("refuse une mission inconnue", async () => {
    await expect(saveRun(t.db, A, "inconnue", [], NOW)).rejects.toThrow();
  });

  it("sans rejoueur injecté, le rejeu passe par le pool de processus de rejeu (jamais dans le serveur)", async () => {
    const pool = getReplayPool();
    const before = pool.stats().completed;
    const r = await saveRun(t.db, A, "initiation", SOLUTION, NOW);
    expect(r).toMatchObject({ captured: true, xpEarned: 100 });
    expect(pool.stats().completed).toBe(before + 1);
    expect(pool.stats().processes).toBeGreaterThan(0);
  });

  /** Rejeu en mémoire retenu jusqu'à `release()` : simule l'attente du processus de rejeu. */
  function deferredReplay() {
    let release!: () => void;
    const replay: Replayer = (i) => new Promise((resolve) => (release = () => resolve(replayInProcess(missions)(i))));
    return { replay, release: () => release() };
  }

  it("« Recommencer » (DELETE) pendant le rejeu : rien n'est écrit, la partie effacée n'est pas ressuscitée", async () => {
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW);
    const { replay, release } = deferredReplay();
    const saving = saveRun(t.db, A, "initiation", SOLUTION, NOW, { replay });
    await clearRun(t.db, A, "initiation");
    release();
    await expect(saving).rejects.toBeInstanceOf(RunRestartedError);
    expect(await getRun(t.db, A, "initiation")).toBeNull();
    expect(progressRow(A)).toBeUndefined();
  });

  it("partie recommencée et recréée (autre date) pendant le rejeu : refus, la nouvelle partie est intacte", async () => {
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW);
    const { replay, release } = deferredReplay();
    const saving = saveRun(t.db, A, "initiation", SOLUTION, NOW, { replay });
    await clearRun(t.db, A, "initiation");
    const again = new Date("2026-12-08T09:59:00Z");
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW, { startedAt: again, replay: replayInProcess(missions) });
    release();
    await expect(saving).rejects.toBeInstanceOf(RunRestartedError);
    expect(await getRun(t.db, A, "initiation")).toEqual({ readable: true, actions: SOLUTION.slice(0, 1), startedAt: again.toISOString() });
  });

  it("partie inchangée pendant le rejeu (cas normal) : enregistrée", async () => {
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW);
    const { replay, release } = deferredReplay();
    const saving = saveRun(t.db, A, "initiation", SOLUTION, NOW, { replay });
    release();
    await expect(saving).resolves.toMatchObject({ captured: true });
  });

  it.each([
    ["mémoire", new ReplayAbortedError("memory")],
    ["délai", new ReplayAbortedError("timeout")],
    ["serveur occupé", new ReplayBusyError()],
  ])("rejeu refusé (%s) : l'erreur remonte, rien n'est enregistré", async (_name, error) => {
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW);
    const replay = () => Promise.reject(error);
    await expect(saveRun(t.db, A, "initiation", SOLUTION, NOW, { replay })).rejects.toBe(error);
    expect(await getRun(t.db, A, "initiation")).toMatchObject({ actions: SOLUTION.slice(0, 1) });
    expect(progressRow(A)).toBeUndefined();
  });
});

describe("saveRun : horloge de la partie (startedAt)", () => {
  const CLIENT = new Date("2026-12-08T09:58:30.123Z");
  const storedStart = (uid = A, missionId = "initiation") =>
    t.db.select().from(missionRuns).where(eq(missionRuns.userId, uid)).all().find((r) => r.missionId === missionId)?.startedAt;
  it("première sauvegarde : date de début du navigateur, jamais écrasée par les suivantes", async () => {
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW, { startedAt: CLIENT });
    expect(storedStart()).toEqual(CLIENT);
    const later = await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 2), new Date("2026-12-09T10:00:00Z"), {
      startedAt: new Date("2026-12-09T09:00:00Z"),
    });
    expect(storedStart()).toEqual(CLIENT);
    expect(later.startedAt).toBe(CLIENT.toISOString());
    expect((await getRun(t.db, A, "initiation"))?.startedAt).toBe(CLIENT.toISOString());
  });

  it("sans date du navigateur (ancien client) : l'heure du serveur", async () => {
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW);
    expect(storedStart()).toEqual(NOW);
  });

  it.each([
    ["très en avance (horloge déréglée)", new Date("2031-07-15T13:47:12Z"), new Date("2031-07-15T13:47:12Z")],
    ["avant la création du compte (horloge en retard)", new Date("2001-02-03T04:05:06.789Z"), new Date("2001-02-03T04:05:06.789Z")],
    ["à la borne basse", STARTED_AT_MIN, STARTED_AT_MIN],
    ["juste avant la borne haute", new Date(STARTED_AT_MAX.getTime() - 1), new Date(STARTED_AT_MAX.getTime() - 1)],
    ["à la borne haute (exclue)", STARTED_AT_MAX, NOW],
    ["avant 2000", new Date(STARTED_AT_MIN.getTime() - 1), NOW],
    ["invalide", new Date(Number.NaN), NOW],
  ])("date du navigateur %s", async (_name, requested, stored) => {
    const r = await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW, { startedAt: requested });
    expect(storedStart()).toEqual(stored);
    // Le résultat renvoie la date retenue : le navigateur rejoue sa partie avec elle si elle diffère.
    expect(r.startedAt).toBe(stored.toISOString());
  });

  it("l'heure peut décider de la partie (jeu du shell) : le serveur rejoue avec la date du navigateur, même déréglée", async () => {
    const def = missions[0];
    const startedAt = new Date("2031-07-15T13:00:00Z");
    const live = MissionRun.create(def, { startedAt });
    live.execute(`curl -sI http://10.10.0.10/ | grep ":00:01 GMT" && submit ${def.flag}`);
    expect(live.progress().captured).toBe(true);
    expect(await saveRun(t.db, A, def.id, live.actions(), NOW, { startedAt })).toMatchObject({ captured: true, startedAt: startedAt.toISOString() });
  });

  it("partie recommencée (sauvegarde effacée) : nouvelle date de début", async () => {
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW, { startedAt: CLIENT });
    await clearRun(t.db, A, "initiation");
    const again = new Date("2026-12-08T09:59:00Z");
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW, { startedAt: again });
    expect(storedStart()).toEqual(again);
  });

  it("le rejeu suit l'horloge de la partie : date de début enregistrée + une seconde par action", async () => {
    const clocks: (() => Date)[] = [];
    const spy: MissionDefinition = {
      ...missions[0],
      createWorld: (clock) => {
        clocks.push(clock);
        return missions[0].createWorld(clock);
      },
    };
    const list = [spy];
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 2), NOW, { startedAt: CLIENT, list, replay: replayInProcess(list) });
    expect(clocks.at(-1)!().toISOString()).toBe("2026-12-08T09:58:32.123Z");
    // Sauvegarde suivante : la date envoyée est ignorée, le rejeu reprend la date enregistrée.
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 3), NOW, {
      startedAt: new Date("2026-12-08T09:00:00Z"),
      list,
      replay: replayInProcess(list),
    });
    expect(clocks.at(-1)!().toISOString()).toBe("2026-12-08T09:58:33.123Z");
  });

  describe("parties d'exemple des missions 0 à 2 : mêmes résultats et chemins qu'avec l'ancienne horloge fixe du serveur", () => {
    const OLD_REPLAY_CLOCK = () => new Date("2026-01-01T00:00:00Z");

    it.each(EXAMPLE_RUNS.map(([id, actions], i) => [`${id} #${i}`, id, actions] as const))("%s", async (_name, id, actions) => {
      const def = missions.find((m) => m.id === id)!;
      const before = MissionRun.restore(def, actions, { clock: OLD_REPLAY_CLOCK, keepTranscript: false });
      const expected = { ...before.progress(), hintsUsed: before.hintsUsed() };
      for (const [uid, startedAt] of [
        [A, CLIENT],
        [B, new Date("2026-12-08T09:59:59.999Z")],
      ] as const) {
        expect(await saveRun(t.db, uid, id, actions, NOW, { startedAt })).toMatchObject(expected);
        expect(storedStart(uid, id)).toEqual(startedAt);
        const paths = progressRow(uid)?.pathsFound;
        expect(paths === undefined ? [] : JSON.parse(paths)).toEqual(before.progress().captured ? before.pathsAchieved() : []);
      }
      expect(before.pathsAchieved().length > 0).toBe(before.progress().captured);
    });
  });
});

describe("RunActionsSchema", () => {
  it("valide les actions et les limites", () => {
    expect(RunActionsSchema.safeParse([cmd("ls"), hint]).success).toBe(true);
    expect(RunActionsSchema.safeParse([cmd("ssh admin@10.10.0.10"), { type: "interrupt" }]).success).toBe(true);
    expect(RunActionsSchema.safeParse([cmd("a".repeat(501))]).success).toBe(false);
    expect(RunActionsSchema.safeParse([cmd("a".repeat(500))]).success).toBe(true);
    expect(RunActionsSchema.safeParse([cmd("é".repeat(500))]).success).toBe(true);
    expect(RunActionsSchema.safeParse(Array.from({ length: 2001 }, () => hint)).success).toBe(false);
  });

  it("type connu mal formé : refusé", () => {
    expect(RunActionsSchema.safeParse([{ type: "cmd" }]).success).toBe(false);
    expect(RunActionsSchema.safeParse([{ type: "cmd", line: 3 }]).success).toBe(false);
    expect(RunActionsSchema.safeParse([{ type: 5 }]).success).toBe(false);
    expect(RunActionsSchema.safeParse([{}]).success).toBe(false);
    expect(RunActionsSchema.safeParse(["ls"]).success).toBe(false);
    expect(RunActionsSchema.safeParse([null]).success).toBe(false);
  });

  it("type inconnu (version plus récente) : accepté tel quel dans sa limite de taille", () => {
    const foreign = { type: "fix", file: "/etc/nginx.conf", patch: { line: 3 } };
    const ok = RunActionsSchema.safeParse([foreign]);
    expect(ok.success && ok.data).toEqual([foreign]);
    const big = { type: "fix", data: "x".repeat(MAX_FOREIGN_ACTION_BYTES) };
    expect(RunActionsSchema.safeParse([big]).success).toBe(false);
    expect(RunActionsSchema.safeParse([{ type: "x".repeat(65) }]).success).toBe(false);
  });
});

describe("RunActionsSchema : actions script", () => {
  const tcp = (port: number): NetCall => ({ kind: "tcp", host: "10.10.0.10", port });
  const script = (over: Record<string, unknown> = {}) => ({
    type: "script",
    lang: "python",
    file: "outils/scan.py",
    calls: [tcp(80)],
    stdout: "80 ouvert\n",
    stderr: "",
    exitCode: 0,
    ...over,
  });
  const ok = (actions: unknown[]) => RunActionsSchema.safeParse(actions).success;

  it("accepte une action script bien formée, telle quelle", () => {
    const parsed = RunActionsSchema.safeParse([script()]);
    expect(parsed.success && parsed.data).toEqual([script()]);
    expect(ok([script({ lang: "js", file: "a.js" })])).toBe(true);
    expect(ok([script({ calls: [{ kind: "dns", host: "web01" }] })])).toBe(true);
  });

  it("limites : 500 appels, sorties de 20 000 caractères, chemin et langage", () => {
    expect(ok([script({ calls: Array.from({ length: 500 }, () => tcp(22)) })])).toBe(true);
    expect(ok([script({ calls: Array.from({ length: 501 }, () => tcp(22)) })])).toBe(false);
    expect(ok([script({ stdout: "x".repeat(20_000) })])).toBe(true);
    expect(ok([script({ stdout: "x".repeat(20_001) })])).toBe(false);
    expect(ok([script({ stderr: "x".repeat(20_001) })])).toBe(false);
    for (const file of ["../x.py", "/x.py", "a/../b.py", "./a.py", "a/./b.py", "x.txt", "", "a".repeat(118) + ".py", "a b.py"]) {
      expect(ok([script({ file })]), file).toBe(false);
    }
    expect(ok([script({ file: "x.js" })])).toBe(false); // extension ≠ langage
    expect(ok([script({ lang: "ruby" })])).toBe(false);
    expect(ok([script({ exitCode: 1.5 })])).toBe(false);
    expect(ok([script({ exitCode: 256 })])).toBe(false);
  });

  it("appels invalides : forme, port, champ en plus, taille", () => {
    expect(ok([script({ calls: [{ kind: "ftp", host: "h", port: 21 }] })])).toBe(false);
    expect(ok([script({ calls: [tcp(0)] })])).toBe(false);
    expect(ok([script({ calls: [{ ...tcp(22), extra: 1 }] })])).toBe(false);
    const big: NetCall = { kind: "tcp", host: "h", port: 80, send: "x".repeat(MAX_NET_CALL_CHARS) };
    expect(ok([script({ calls: [big] })])).toBe(false);
  });

  it("au plus 5 000 appels enregistrés dans une partie", () => {
    const full = script({ calls: Array.from({ length: 500 }, () => tcp(22)) });
    expect(ok(Array.from({ length: 10 }, () => full))).toBe(true);
    expect(ok([...Array.from({ length: 10 }, () => full), script()])).toBe(false);
  });

  it("taille cumulée des actions script bornée par MAX_RUN_SCRIPT_CHARS", () => {
    const heavy = script({ stdout: "x".repeat(20_000), stderr: "y".repeat(20_000), calls: [] });
    const n = Math.floor(MAX_RUN_SCRIPT_CHARS / JSON.stringify(heavy).length);
    expect(ok(Array.from({ length: n }, () => heavy))).toBe(true);
    expect(ok(Array.from({ length: n + 1 }, () => heavy))).toBe(false);
  });

  it("MAX_RUN_BODY_BYTES déduit du poids maximal déclaré par chaque type ; chaque action la plus lourde tient dans le sien", () => {
    expect(Object.keys(ACTION_MAX_BYTES).sort()).toEqual(["cmd", "file-write", "fix-check", "fix-edit", "fix-reveal", "hint", "interrupt", "script"]);
    expect(MAX_RUN_BODY_BYTES).toBe(
      MAX_ACTIONS * ACTION_MAX_BYTES.cmd.perAction +
        ACTION_MAX_BYTES.script.perRun +
        ACTION_MAX_BYTES["fix-edit"].perRun +
        ACTION_MAX_BYTES["file-write"].perRun +
        1024,
    );
    for (const type of ["fix-check", "fix-reveal"] as const) {
      expect(Buffer.byteLength(JSON.stringify({ type }) + ","), type).toBeLessThanOrEqual(ACTION_MAX_BYTES[type].perAction);
    }
    const worstCmd = JSON.stringify(cmd("\u0001".repeat(MAX_COMMAND_LENGTH))) + ",";
    expect(Buffer.byteLength(worstCmd)).toBeLessThanOrEqual(ACTION_MAX_BYTES.cmd.perAction);
    expect(Buffer.byteLength(JSON.stringify(hint) + ",")).toBeLessThanOrEqual(ACTION_MAX_BYTES.hint.perAction);
    expect(Buffer.byteLength(JSON.stringify({ type: "interrupt" }) + ",")).toBeLessThanOrEqual(ACTION_MAX_BYTES.interrupt.perAction);
    // Une action de type inconnu (au plafond) tient aussi dans le poids d'une action.
    expect(MAX_FOREIGN_ACTION_BYTES + 1).toBeLessThanOrEqual(ACTION_MAX_BYTES.cmd.perAction);
  });

  it("le pire corps valide tient dans MAX_RUN_BODY_BYTES", () => {
    // Commandes au plafond (caractères échappés en \u00XX) et journal des scripts plein de caractères de 3 octets.
    const cmds = Array.from({ length: MAX_ACTIONS - 60 }, () => cmd("\u0001".repeat(500)));
    const heavy = script({ stdout: "é".repeat(20_000), stderr: "€".repeat(20_000), calls: [] });
    const n = Math.floor(MAX_RUN_SCRIPT_CHARS / JSON.stringify(heavy).length);
    const actions = [...cmds, ...Array.from({ length: n }, () => heavy)];
    expect(ok(actions)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify({ actions }))).toBeLessThanOrEqual(MAX_RUN_BODY_BYTES);
  });
});

describe("saveRun : actions script", () => {
  it("rejoue les appels enregistrés (sans code) : mêmes objectifs que la partie", async () => {
    const http = (method: string, path: string, body = ""): NetCall => ({
      kind: "http",
      host: "10.10.0.10",
      port: 80,
      method,
      path,
      headers: { Host: "10.10.0.10", "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const actions = [
      cmd("cat mission.txt"),
      {
        type: "script",
        lang: "python",
        file: "attaque.py",
        calls: [{ kind: "tcp", host: "10.10.0.10", port: 80 }, http("GET", "/"), http("POST", "/login", "user=webadmin&pass=Pixel2024!")],
        stdout: "",
        stderr: "",
        exitCode: 0,
      },
    ] as const;
    const parsed = RunActionsSchema.parse(actions);
    const r = await saveRun(t.db, A, "initiation", parsed, NOW);
    expect(r).toMatchObject({ done: 4, total: 5, captured: false });
  });

  it("le délai de rejeu s'applique entre les appels d'un script", async () => {
    const calls = Array.from({ length: 500 }, () => ({ kind: "tcp" as const, host: "10.10.0.10", port: 22 }));
    const actions = Array.from({ length: 10 }, () => ({ type: "script" as const, lang: "python" as const, file: "a.py", calls, stdout: "", stderr: "", exitCode: 0 }));
    let checks = 0;
    const now = vi.spyOn(Date, "now");
    const t0 = 1_000_000;
    now.mockImplementation(() => t0 + checks++);
    // Horloge simulée dans ce processus : rejeu dans le processus (le processus de rejeu a sa propre horloge).
    const replay = replayInProcess(missions);
    await expect(saveRun(t.db, A, "initiation", actions, NOW, { budgetMs: 100, replay })).rejects.toThrow(ReplayBudgetError);
    now.mockRestore();
    expect(checks).toBeLessThan(200);
  });
});

describe("RunActionsSchema : actions de correction", () => {
  const edit = (over: Record<string, unknown> = {}) => ({ type: "fix-edit", host: FIX_TARGET, path: SITE_CONF, content: GOOD_FIX, ...over });
  const ok = (actions: unknown[]) => RunActionsSchema.safeParse(actions).success;

  it("accepte fix-edit, fix-check, fix-reveal bien formés, tels quels", () => {
    const actions = [edit(), { type: "fix-check" }, { type: "fix-reveal" }];
    const parsed = RunActionsSchema.safeParse(actions);
    expect(parsed.success && parsed.data).toEqual(actions);
  });

  it("limites : contenu de 100 000 octets UTF-8, hôte, chemin, champs", () => {
    expect(ok([edit({ content: "x".repeat(MAX_FIX_CONTENT_BYTES) })])).toBe(true);
    expect(ok([edit({ content: "x".repeat(MAX_FIX_CONTENT_BYTES + 1) })])).toBe(false);
    expect(ok([edit({ content: "é".repeat(MAX_FIX_CONTENT_BYTES / 2 + 1) })])).toBe(false);
    expect(ok([edit({ host: "h".repeat(256) })])).toBe(false);
    expect(ok([edit({ path: "/" + "p".repeat(1024) })])).toBe(false);
    expect(ok([edit({ content: undefined })])).toBe(false);
    expect(ok([{ type: "fix-edit", host: FIX_TARGET, path: SITE_CONF }])).toBe(false);
    expect(ok([{ type: "fix-check", extra: 1 }])).toBe(true); // champ en trop ignoré (zod)
  });

  it("taille cumulée des fix-edit bornée par MAX_RUN_FIX_CHARS ; le pire corps tient dans MAX_RUN_BODY_BYTES", () => {
    const big = edit({ content: "x".repeat(MAX_FIX_CONTENT_BYTES) });
    const n = Math.floor(MAX_RUN_FIX_CHARS / JSON.stringify(big).length);
    expect(ok(Array.from({ length: n }, () => big))).toBe(true);
    expect(ok(Array.from({ length: n + 1 }, () => big))).toBe(false);
    // Caractères de 3 octets : 33 333 par fichier (99 999 octets).
    const heavy = edit({ content: "€".repeat(MAX_FIX_CONTENT_BYTES / 3) });
    const m = Math.floor(MAX_RUN_FIX_CHARS / JSON.stringify(heavy).length);
    const actions = Array.from({ length: m }, () => heavy);
    expect(ok(actions)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(actions))).toBeLessThanOrEqual(ACTION_MAX_BYTES["fix-edit"].perRun);
  });
});

describe("RunActionsSchema et saveRun : file-write (scripts bash de l'onglet Code)", () => {
  const write = (path: string, content: string) => ({ type: "file-write", path, content });
  const ok = (actions: unknown[]) => RunActionsSchema.safeParse(actions).success;
  const def: MissionDefinition = {
    id: "script-bash",
    order: 1,
    title: "Script",
    thematique: "decouverte",
    niveau: 1,
    format: "scenario",
    etiquettes: ["reconnaissance"],
    xp: 10,
    summary: "s",
    briefing: "b",
    scope: ["10.10.0.10"],
    objectives: [
      { id: "lance", label: "lance", isDone: (ev) => ev.some((e) => e.type === "script_run" && e.path === "/home/recrue/scripts/verif.sh"), hints: ["a", "b", "c"] },
      { id: "web", label: "web", isDone: (ev) => ev.some((e) => e.type === "http_request" && e.host === "10.10.0.10"), hints: ["a", "b", "c"] },
    ],
    flag: "CYBERLAB{x}",
    paths: [],
    debrief: "d",
    createWorld: (clock) => makeTestWorld(clock),
  };
  const list = [def];
  const VERIF = "#!/bin/bash\ncurl -s http://10.10.0.10/ > /dev/null && echo ok\n";

  it("accepte un file-write bien formé, tel quel", () => {
    const actions = [write("verif.sh", VERIF), write("outils/scan-v2.sh", "")];
    const parsed = RunActionsSchema.safeParse(actions);
    expect(parsed.success && parsed.data).toEqual(actions);
  });

  it("refusé à la lecture du journal : hors ~/scripts, .., extension, trop gros, champs", () => {
    for (const path of ["../x.sh", "/home/recrue/x.sh", "a/../x.sh", "x.py", "x", ".sh", "a//b.sh", "x".repeat(118) + ".sh"]) {
      expect(ok([write(path, "echo")]), path).toBe(false);
    }
    expect(ok([write("a.sh", "x".repeat(MAX_FIX_CONTENT_BYTES))])).toBe(true);
    expect(ok([write("a.sh", "x".repeat(MAX_FIX_CONTENT_BYTES + 1))])).toBe(false);
    expect(ok([write("a.sh", "é".repeat(MAX_FIX_CONTENT_BYTES / 2 + 1))])).toBe(false);
    expect(ok([{ type: "file-write", path: "a.sh" }])).toBe(false);
    expect(ok([{ type: "file-write", path: 1, content: "" }])).toBe(false);
  });

  it("taille cumulée bornée par MAX_RUN_FILE_BYTES (octets UTF-8 du JSON) ; le pire corps tient dans son poids", () => {
    const weight = (a: unknown) => Buffer.byteLength(JSON.stringify(a)) + 1;
    for (const big of [write("a.sh", "x".repeat(MAX_FIX_CONTENT_BYTES)), write("a.sh", "€".repeat(MAX_FIX_CONTENT_BYTES / 3)), write("a.sh", "\u0001".repeat(16_000))]) {
      const n = Math.floor(MAX_RUN_FILE_BYTES / weight(big));
      expect(ok(Array.from({ length: n }, () => big))).toBe(true);
      expect(ok(Array.from({ length: n + 1 }, () => big))).toBe(false);
      expect(Buffer.byteLength(JSON.stringify(Array.from({ length: n }, () => big)))).toBeLessThanOrEqual(ACTION_MAX_BYTES["file-write"].perRun);
    }
  });

  it("corps maximal d'une sauvegarde sous 16 Mio (taille par défaut du proxy de Next)", () => {
    expect(MAX_RUN_BODY_BYTES).toBeLessThan(16 * 1024 * 1024);
  });

  it("le serveur rejoue file-write : même monde, mêmes objectifs que la partie du navigateur", async () => {
    const actions = RunActionsSchema.parse([write("verif.sh", VERIF), cmd("chmod +x scripts/verif.sh"), cmd("./scripts/verif.sh")]) as RunAction[];
    const client = MissionRun.restore(def, actions, { startedAt: NOW });
    expect(client.objectives().map((o) => o.done)).toEqual([true, true]);
    const r = await saveRun(t.db, A, def.id, actions, NOW, { list, replay: replayInProcess(list) });
    expect(r).toMatchObject({ done: 2, total: 2 });
    // Sans l'écriture, le script n'existe pas : rien n'est validé.
    const without = await saveRun(t.db, B, def.id, actions.slice(1), NOW, { list, replay: replayInProcess(list) });
    expect(without).toMatchObject({ done: 0, total: 2 });
  });
});

describe("saveRun : phase de correction", () => {
  const def = makeFixMission();
  const list = [def];
  const CAPTURE: RunAction[] = [cmd(`curl http://${FIX_TARGET}/secret.txt`), cmd(`submit ${FIX_SECRET}`)];
  const fixEdit = (content: string): RunAction => ({ type: "fix-edit", host: FIX_TARGET, path: SITE_CONF, content });
  const check: RunAction = { type: "fix-check" };
  const reveal: RunAction = { type: "fix-reveal" };
  const save = (actions: RunAction[]) => saveRun(t.db, A, def.id, actions, NOW, { list, replay: replayInProcess(list) });

  it("capture seule : XP de base, aucune correction enregistrée", async () => {
    expect(await save(CAPTURE)).toMatchObject({ captured: true, xpEarned: 100 });
    expect(progressRow(A)).toMatchObject({ fixValidated: false, fixRevealedBeforeValidation: false, hardeningCount: 0 });
  });

  it("correction refusée : pas de bonus", async () => {
    expect(await save([...CAPTURE, fixEdit("deny /\n"), check])).toMatchObject({ xpEarned: 100 });
    expect(progressRow(A)?.fixValidated).toBe(false);
  });

  it("correction validée : +50 % ; renforcement : +10 %", async () => {
    expect(await save([...CAPTURE, fixEdit(GOOD_FIX), check])).toMatchObject({ captured: true, xpEarned: 150 });
    expect(progressRow(A)).toMatchObject({ fixValidated: true, fixRevealedBeforeValidation: false, hardeningCount: 0 });
    expect(await save([...CAPTURE, fixEdit(REFERENCE_FIX), check])).toMatchObject({ xpEarned: 160 });
    expect(progressRow(A)?.hardeningCount).toBe(1);
    expect((await getDashboard(t.db, A, list)).totalXp).toBe(160);
    expect((await getDashboard(t.db, A, list)).missions[0]).toMatchObject({ fix: "validee", paths: { found: 1, total: 1 } });
  });

  it("référence affichée avant la validation : bonus divisé par deux", async () => {
    expect(await save([...CAPTURE, reveal, fixEdit(REFERENCE_FIX), check])).toMatchObject({ xpEarned: 135 });
    expect(progressRow(A)).toMatchObject({ fixValidated: true, fixRevealedBeforeValidation: true, hardeningCount: 1 });
  });

  it("meilleur résultat conservé d'une partie à l'autre", async () => {
    await save([...CAPTURE, fixEdit(REFERENCE_FIX), check]);
    // Partie suivante : référence vue avant, renforcement absent → rien n'est perdu.
    expect(await save([...CAPTURE, reveal, fixEdit(GOOD_FIX), check])).toMatchObject({ xpEarned: 160 });
    expect(progressRow(A)).toMatchObject({ fixValidated: true, fixRevealedBeforeValidation: false, hardeningCount: 1 });
    // Partie recommencée sans correction : rien n'est perdu non plus.
    expect(await save(CAPTURE)).toMatchObject({ xpEarned: 160 });
  });

  it("une validation avec référence vue améliore une progression sans correction, puis une validation propre la remplace", async () => {
    await save([...CAPTURE, reveal, fixEdit(GOOD_FIX), check]);
    expect(progressRow(A)).toMatchObject({ fixValidated: true, fixRevealedBeforeValidation: true });
    await save([...CAPTURE, fixEdit(GOOD_FIX), check]);
    expect(progressRow(A)).toMatchObject({ fixValidated: true, fixRevealedBeforeValidation: false });
    expect((await getDashboard(t.db, A, list)).totalXp).toBe(150);
  });

  it("le serveur recalcule tout par rejeu : une vérification avant capture est sans effet", async () => {
    expect(await save([fixEdit(GOOD_FIX), check, ...CAPTURE])).toMatchObject({ captured: true, xpEarned: 100 });
    expect(progressRow(A)?.fixValidated).toBe(false);
  });

  it("XP : renforcements enregistrés limités à ceux que la mission définit encore", async () => {
    await save([...CAPTURE, fixEdit(REFERENCE_FIX), check]);
    // La mission n'a qu'un renforcement : un nombre plus grand (mission modifiée, ligne altérée) est borné.
    t.db.update(missionProgress).set({ hardeningCount: 7 }).run();
    expect((await getDashboard(t.db, A, list)).totalXp).toBe(160);
    expect(await save([...CAPTURE, fixEdit(REFERENCE_FIX), check])).toMatchObject({ xpEarned: 160 });
    // Sans aucun renforcement défini : aucun bonus de renforcement.
    const bare: MissionDefinition = { ...def, correction: { ...def.correction!, hardening: [] } };
    expect((await getDashboard(t.db, A, [bare])).totalXp).toBe(150);
  });

  it("XP : seuls les chemins encore définis par la mission comptent", async () => {
    await save(CAPTURE);
    t.db.update(missionProgress).set({ pathsFound: '["lecture-directe","chemin-retire","autre"]' }).run();
    expect((await getDashboard(t.db, A, list)).totalXp).toBe(100);
  });
});

describe("getRun : relecture tolérante", () => {
  const store = (actions: string, schemaVersion = 1) =>
    t.db
      .insert(missionRuns)
      .values({ userId: A, missionId: "initiation", actions, schemaVersion, done: 2, total: 5, startedAt: NOW, updatedAt: NOW })
      .run();

  it("action de type inconnu : conservée, puis préservée par une nouvelle sauvegarde", async () => {
    const foreign = { type: "fix", file: "/etc/nginx.conf" };
    store(JSON.stringify([...SOLUTION.slice(0, 2), foreign]));
    const saved = await getRun(t.db, A, "initiation");
    expect(saved).toEqual({ readable: true, actions: [...SOLUTION.slice(0, 2), foreign], startedAt: NOW.toISOString() });
    if (!saved?.readable) throw new Error("illisible");

    const r = await saveRun(t.db, A, "initiation", [...saved.actions, SOLUTION[2]], NOW);
    expect(r).toMatchObject({ done: 3, total: 5 });
    expect((await getRun(t.db, A, "initiation"))).toMatchObject({ actions: [...SOLUTION.slice(0, 2), foreign, SOLUTION[2]] });
  });

  it("commande plus longue que la limite actuelle : conservée et rejouée", async () => {
    const long = cmd(`echo ${"a".repeat(600)}`);
    store(JSON.stringify([SOLUTION[0], long]));
    expect(await getRun(t.db, A, "initiation")).toMatchObject({ readable: true, actions: [SOLUTION[0], long] });
  });

  it.each([
    ["JSON corrompu", "[{\"type\":\"cmd\",", 1],
    ["pas une liste", '{"type":"cmd"}', 1],
    ["élément sans type", '[{"type":"cmd","line":"ls"},{"line":"ls"}]', 1],
    ["élément qui n'est pas un objet", '[{"type":"hint"}, 3]', 1],
    ["version de format inconnue", "[]", 2],
  ])("%s : partie signalée illisible (jamais vidée), erreur journalisée", async (_name, json, version) => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    store(json, version);
    expect(await getRun(t.db, A, "initiation")).toEqual({ readable: false, startedAt: NOW.toISOString() });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0][0])).toContain("initiation");
    spy.mockRestore();
    // La ligne n'est pas modifiée par la lecture.
    expect(t.client.prepare("select actions from mission_runs").get()).toEqual({ actions: json });
  });
});

describe("getDashboard", () => {
  const fake: MissionDefinition = {
    ...missions[0],
    id: "suite",
    order: 2,
    title: "Suite",
  };
  const list = [missions[0], fake];

  it("calcule états et XP ; aucune mission verrouillée", async () => {
    let d = await getDashboard(t.db, A, list);
    expect(d.totalXp).toBe(0);
    expect(d.rank.current.id).toBe("recrue");
    expect(d.missions.map((m) => [m.id, m.state, m.run])).toEqual([
      ["initiation", "nouvelle", null],
      ["suite", "nouvelle", null],
    ]);
    for (const m of d.missions) expect(m).not.toHaveProperty("unlocked");

    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 2), NOW);
    d = await getDashboard(t.db, A, list);
    expect(d.missions[0]).toMatchObject({ state: "en-cours", run: { done: 2, total: 5, captured: false }, xp: 0 });

    await saveRun(t.db, A, "initiation", SOLUTION, NOW);
    d = await getDashboard(t.db, A, list);
    expect(d.missions[0]).toMatchObject({ state: "terminee", xp: 100, completedAt: NOW.toISOString() });
    expect(d.totalXp).toBe(100);

    await clearRun(t.db, A, "initiation");
    d = await getDashboard(t.db, A, list);
    expect(d.missions[0]).toMatchObject({ state: "terminee", run: null });
  });

  it("expose le classement du catalogue et la date de dernière mise à jour de la partie en cours", async () => {
    const later = new Date(NOW.getTime() + 60_000);
    let d = await getDashboard(t.db, A, list);
    expect(d.missions[0]).toMatchObject({
      thematique: missions[0].thematique,
      niveau: missions[0].niveau,
      format: missions[0].format,
      etiquettes: missions[0].etiquettes,
      updatedAt: null,
    });
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 1), NOW);
    await saveRun(t.db, A, "initiation", SOLUTION.slice(0, 2), later);
    d = await getDashboard(t.db, A, list);
    expect(d.missions.map((m) => [m.id, m.updatedAt])).toEqual([
      ["initiation", later.getTime()],
      ["suite", null],
    ]);
    // Partie effacée : plus de date (la mission n'est plus « en cours »).
    await clearRun(t.db, A, "initiation");
    expect((await getDashboard(t.db, A, list)).missions[0].updatedAt).toBeNull();
  });
});

describe("mission 1 (boulangerie) : ouverte d'emblée, chemins trouvés", () => {
  const LOGIN = "http://10.10.1.10/gestion/connexion.php";
  const SUBMIT = cmd("submit CYBERLAB{fournil_grand_ouvert}");
  const DEFAUT = [cmd("curl http://10.10.1.10/gestion/LISEZMOI.txt"), cmd(`curl -d "identifiant=admin&motdepasse=admin123" ${LOGIN}`), SUBMIT];
  const SAUVEGARDE = [cmd("curl http://10.10.1.10/sauvegardes/site-config.bak"), cmd(`curl -d "identifiant=martin&motdepasse=Chouquette1987" ${LOGIN}`), SUBMIT];
  const boulangerie = missions.find((m) => m.id === "boulangerie")!;

  it("compte neuf : toutes les missions sont proposées, sans en réussir d'autres d'abord", async () => {
    const d = await getDashboard(t.db, A);
    expect(d.missions.map((m) => [m.id, m.state])).toEqual([
      ["initiation", "nouvelle"],
      ["boulangerie", "nouvelle"],
      ["serveur-oublie", "nouvelle"],
      ["linux-reperes", "nouvelle"],
      ["linux-journaux", "nouvelle"],
      ["linux-droits", "nouvelle"],
      ["linux-processus", "nouvelle"],
      ["linux-donnees", "nouvelle"],
      ["linux-script", "nouvelle"],
    ]);
  });

  it("le serveur oublié se réussit directement, sans l'initiation ni la boulangerie", async () => {
    const serveur = missions.find((m) => m.id === "serveur-oublie")!;
    const actions = EXAMPLE_RUNS.find(([id]) => id === "serveur-oublie")![1];
    const r = await saveRun(t.db, A, "serveur-oublie", actions, NOW);
    expect(r).toMatchObject({ captured: true });
    expect(getCompletedIds(t.db, A)).toEqual(new Set(["serveur-oublie"]));
    expect(getProgress(t.db, A, serveur)).toMatchObject({ bestBaseXp: expect.any(Number) });
    expect((await getDashboard(t.db, A)).missions[2]).toMatchObject({ id: "serveur-oublie", state: "terminee" });
  });

  it("getProgress : chemins fusionnés de toutes les parties réussies, filtrés par la mission", async () => {
    const paths = () => getProgress(t.db, A, boulangerie)?.pathsFound;
    expect(getProgress(t.db, A, boulangerie)).toBeNull();
    await saveRun(t.db, A, "boulangerie", DEFAUT, NOW);
    expect(getProgress(t.db, A, boulangerie)).toEqual({
      bestBaseXp: 150,
      pathsFound: ["identifiants-par-defaut"],
      fixValidated: false,
      fixRevealedBeforeValidation: false,
      hardeningCount: 0,
    });
    // Nouvelle partie (Rejouer) par l'autre chemin : les deux sont gardés.
    await clearRun(t.db, A, "boulangerie");
    expect(await saveRun(t.db, A, "boulangerie", SAUVEGARDE, NOW)).toMatchObject({ captured: true, xpEarned: 150 + 38 });
    expect(paths()).toEqual(["identifiants-par-defaut", "sauvegarde-exposee"]);
    // Un chemin qui n'existe plus dans la mission est ignoré ; les autres utilisateurs ne voient rien.
    t.db.update(missionProgress).set({ pathsFound: JSON.stringify(["ancien", "sauvegarde-exposee"]) }).where(eq(missionProgress.userId, A)).run();
    expect(paths()).toEqual(["sauvegarde-exposee"]);
    expect(getProgress(t.db, B, boulangerie)).toBeNull();
  });

  it("le débrief calcule la même XP que le serveur (progressXp sur getProgress)", async () => {
    await saveRun(t.db, A, "boulangerie", DEFAUT, NOW);
    const r = await saveRun(t.db, A, "boulangerie", [hint, ...SAUVEGARDE], NOW);
    expect(progressXp(boulangerie, getProgress(t.db, A, boulangerie))).toBe(r.xpEarned);
  });

  it("getDashboard : chemins trouvés x/y, état de la correction, XP maximale des missions", async () => {
    await saveRun(t.db, A, "initiation", SOLUTION, NOW);
    await saveRun(t.db, A, "boulangerie", DEFAUT, NOW);
    const d = await getDashboard(t.db, A);
    expect(d.missions.map((m) => [m.id, m.paths, m.fix])).toEqual([
      ["initiation", { found: 1, total: missions[0].paths.length }, "a-faire"],
      ["boulangerie", { found: 1, total: boulangerie.paths.length }, "a-faire"],
      ["serveur-oublie", { found: 0, total: missions[2].paths.length }, "a-faire"],
      // Parcours Bases Linux : pas de phase de correction.
      ["linux-reperes", { found: 0, total: 2 }, null],
      ["linux-journaux", { found: 0, total: 2 }, null],
      ["linux-droits", { found: 0, total: 2 }, null],
      ["linux-processus", { found: 0, total: 2 }, null],
      ["linux-donnees", { found: 0, total: 2 }, null],
      ["linux-script", { found: 0, total: 2 }, null],
    ]);
    expect(d.maxXp).toBe(missions.reduce((n, m) => n + maxMissionXp(m), 0));
    // XP maximale de chaque mission (affichée sur la carte avant la réussite), quel que soit l'état.
    expect(d.missions.map((m) => [m.id, m.maxXp])).toEqual(missions.map((m) => [m.id, maxMissionXp(m)]));
    expect(d.missions.reduce((n, m) => n + m.maxXp, 0)).toBe(d.maxXp);
  });
});

describe("script sauvegardé puis relu", () => {
  it("la partie relue (getRun) et re-sauvegardée donne les mêmes objectifs", async () => {
    const actions = RunActionsSchema.parse([
      cmd("cat mission.txt"),
      {
        type: "script",
        lang: "js",
        file: "exemples/requete_http.js",
        calls: [
          { kind: "tcp", host: "10.10.0.10", port: 80 },
          { kind: "http", host: "10.10.0.10", port: 80, method: "GET", path: "/", headers: { Host: "10.10.0.10" }, body: "" },
        ],
        stdout: "Statut : 200\n",
        stderr: "",
        exitCode: 0,
      },
    ]);
    const first = await saveRun(t.db, A, "initiation", actions, NOW);
    const run = await getRun(t.db, A, "initiation");
    expect(run?.readable).toBe(true);
    if (!run?.readable) return;
    expect(run.actions).toEqual(actions);
    const again = await saveRun(t.db, A, "initiation", run.actions, NOW);
    expect(again).toEqual(first);
    expect(first.done).toBeGreaterThan(1);
  });
});

describe("ligne développée par l'historique (!!, !n)", () => {
  it("bornée comme une ligne tapée : la ligne journalisée reste valide pour le serveur", () => {
    expect(MAX_HISTORY_LINE).toBe(MAX_COMMAND_LENGTH);
  });
});
