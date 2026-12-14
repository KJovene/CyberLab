import { describe, expect, it } from "vitest";
import { expectQuick } from "../testing/timing";
import { makeSshWorld, makeTestWorld, TEST_PRIVATE_KEY } from "../testing/fixtures";
import { sshPublicKey } from "../services/ssh";
import { createDefaultRegistry } from "../commands/registry";
import { EVENT_LIMIT_MESSAGE, EventLog, MAX_EVENTS } from "../events/eventLog";
import { ShellSession } from "../shell/session";
import { MissionRun, ReplayBudgetError, SCRIPT_DURING_MODE_MESSAGE, SCRIPT_REMOTE_MESSAGE } from "./missionRun";
import { MAX_RUN_SCRIPT_CHARS, MAX_SCRIPT_OUTPUT, MAX_TRANSCRIPT_ENTRIES } from "./runActions";
import { MAX_NET_CALL_CHARS, type NetCall } from "../net/types";
import type { MissionDefinition } from "./missionTypes";

/** Date de début des parties de test (horloge simulée). */
const AT = { startedAt: new Date("2026-12-08T13:32:00Z") };

const def: MissionDefinition = {
  id: "fake",
  order: 1,
  title: "Mission factice",
  thematique: "decouverte",
  niveau: 1,
  format: "scenario",
  etiquettes: ["reconnaissance"],
  xp: 10,
  summary: "s",
  briefing: "b",
  scope: ["10.10.0.10"],
  objectives: [
    {
      id: "scan",
      label: "scanner",
      guide: "Utilise nmap.",
      isDone: (ev) => ev.some((e) => e.type === "port_discovered" && e.port === 80),
      hints: ["h1", "h2", "h3"],
    },
    {
      id: "flag",
      label: "flag",
      isDone: (ev) => ev.some((e) => e.type === "flag_submitted" && e.correct),
      hints: ["f1", "f2", "f3"],
    },
  ],
  flag: "CYBERLAB{test}",
  paths: [{ id: "p1", label: "p1", category: "c", achieved: (ev) => ev.some((e) => e.type === "flag_submitted" && e.correct) }],
  debrief: "d",
  createWorld: (clock) => makeTestWorld(clock),
};

describe("MissionRun", () => {
  it("démarre en phase attack avec le premier objectif courant", () => {
    const run = new MissionRun(def, AT);
    expect(run.phase()).toBe("attack");
    const o = run.objectives();
    expect(o[0]).toMatchObject({ current: true, done: false, guide: "Utilise nmap." });
    expect(o[1]).toMatchObject({ current: false, done: false });
    expect(o.some((x) => x.done)).toBe(false);
  });

  it("avance l'objectif courant après un scan", () => {
    const run = new MissionRun(def, AT);
    run.execute("nmap 10.10.0.10");
    const o = run.objectives();
    expect(o[0].done).toBe(true);
    expect(o[1].current).toBe(true);
  });

  it("refuse un mauvais flag", () => {
    const run = new MissionRun(def, AT);
    const r = run.execute("submit CYBERLAB{faux}");
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain("[-] Flag incorrect.");
    expect(run.phase()).toBe("attack");
  });

  it("accepte le flag avec des espaces autour", () => {
    const run = new MissionRun(def, AT);
    const r = run.execute('submit "  CYBERLAB{test}  "');
    expect(r.stdout).toBe("[+] Flag valide ! Mission accomplie.");
    expect(run.phase()).toBe("captured");
    expect(run.pathsAchieved()).toEqual(["p1"]);
  });

  it("ignore un retour à la ligne autour du flag", () => {
    const run = new MissionRun(def, AT);
    expect(run.submitFlag("CYBERLAB{test}\n")).toBe(true);
    expect(run.phase()).toBe("captured");
  });

  it("submitGate (P7-R31) : même message pour toute valeur, rien d'enregistré ; jugé une fois par état du journal", () => {
    let calls = 0;
    const gated: MissionDefinition = {
      ...def,
      submitGate: (ev) => {
        calls++;
        return ev.some((e) => e.type === "file_read") ? null : "(CyberLab) pas encore";
      },
    };
    const run = new MissionRun(gated, AT);
    const before = run.events.all().length;
    expect(run.execute("submit CYBERLAB{test}")).toMatchObject({ stdout: "", stderr: "(CyberLab) pas encore", exitCode: 1 });
    expect(run.execute("submit faux")).toMatchObject({ stdout: "", stderr: "(CyberLab) pas encore", exitCode: 1 });
    expect(run.events.all().slice(before).filter((e) => e.type === "flag_submitted")).toEqual([]);
    // Une boucle de réponses ne relit pas le journal à chaque fois : il n'a pas changé.
    calls = 0;
    run.execute("for i in $(seq 1 200); do submit x$i; done");
    expect(calls).toBeLessThanOrEqual(1);
    run.execute("cat /etc/passwd");
    expect(run.execute("submit CYBERLAB{test}").exitCode).toBe(0);
  });

  it("submit sans argument affiche l'usage", () => {
    const run = new MissionRun(def, AT);
    const r = run.execute("submit");
    expect(r.stderr).toBe("usage: submit <flag>");
    expect(r.exitCode).toBe(1);
  });

  it("donne des indices de niveau 1, 2, 3, 3", () => {
    const run = new MissionRun(def, AT);
    const levels = [1, 2, 3, 4].map(() => run.requestHint()?.level);
    expect(levels).toEqual([1, 2, 3, 3]);
    expect(run.hintsUsed()).toBe(4);
  });

  it("la commande hint formate l'indice, puis signale la fin", () => {
    const run = new MissionRun(def, AT);
    expect(run.execute("hint").stdout).toBe("[Indice 1/3 – scanner] h1");
    run.execute("nmap 10.10.0.10");
    run.execute("submit CYBERLAB{test}");
    expect(run.execute("hint").stdout).toBe("Tous les objectifs sont remplis, plus d'indice nécessaire.");
  });

  it("subscribe notifie à chaque événement et se désabonne", () => {
    const run = new MissionRun(def, AT);
    let n = 0;
    const off = run.subscribe(() => n++);
    run.execute("ls");
    expect(n).toBeGreaterThan(0);
    const before = n;
    off();
    run.execute("ls");
    expect(n).toBe(before);
  });

  it("deux parties ont des mondes indépendants", () => {
    const a = new MissionRun(def, AT);
    const b = new MissionRun(def, AT);
    a.execute("echo x > /home/recrue/nouveau.txt");
    expect(a.session.world.attacker.vfs.kind("/home/recrue/nouveau.txt")).toBe("file");
    expect(b.session.world.attacker.vfs.kind("/home/recrue/nouveau.txt")).toBeNull();
  });

  it("submit et hint hors mission", () => {
    const s = new ShellSession({ world: makeTestWorld(), events: new EventLog(), registry: createDefaultRegistry() });
    expect(s.execute("submit x")).toMatchObject({ stderr: "submit: disponible uniquement pendant une mission", exitCode: 1 });
    expect(s.execute("hint")).toMatchObject({ stderr: "hint: disponible uniquement pendant une mission", exitCode: 1 });
  });

  it("journal d'actions et transcript", () => {
    const run = new MissionRun(def, AT);
    run.execute("nmap 10.10.0.10");
    run.requestHint();
    run.execute("");
    expect(run.actions()).toEqual([{ type: "cmd", line: "nmap 10.10.0.10" }, { type: "hint" }]);
    expect(run.transcript()).toHaveLength(1);
    expect(run.transcript()[0].prompt).toBe("recrue@kali:~$ ");
  });

  it("la commande hint n'est journalisée qu'une fois", () => {
    const run = new MissionRun(def, AT);
    run.execute("hint");
    expect(run.actions()).toEqual([{ type: "cmd", line: "hint" }]);
    expect(MissionRun.restore(def, run.actions(), AT).hintsUsed()).toBe(1);
  });

  it("restore reproduit la partie", () => {
    const run = new MissionRun(def, AT);
    run.execute("echo x > /home/recrue/a.txt");
    run.execute("nmap 10.10.0.10");
    run.requestHint();
    run.execute("submit CYBERLAB{test}");
    const r = MissionRun.restore(def, run.actions(), AT);
    expect(r.objectives()).toEqual(run.objectives());
    expect(r.phase()).toBe(run.phase());
    expect(r.hintsUsed()).toBe(run.hintsUsed());
    expect(r.pathsAchieved()).toEqual(run.pathsAchieved());
    expect(r.actions()).toEqual(run.actions());
    expect(r.transcript()).toHaveLength(run.transcript().length);
    expect(r.session.world.attacker.vfs.kind("/home/recrue/a.txt")).toBe("file");
    expect(() => MissionRun.restore(def, [{ type: "x" } as never], AT)).not.toThrow();
  });

  it("progress", () => {
    const run = new MissionRun(def, AT);
    expect(run.progress()).toEqual({ done: 0, total: 2, captured: false });
    run.execute("nmap 10.10.0.10");
    run.execute("submit CYBERLAB{test}");
    expect(run.progress()).toEqual({ done: 2, total: 2, captured: true });
  });
});

describe("rejeu du shell : variables, substitutions, historique", () => {
  it("X=$(cat secret.txt); echo $X > copie se rejoue à l'identique (VFS et événements)", () => {
    const run = new MissionRun(def, AT);
    run.execute("echo s3cret > secret.txt");
    run.execute("X=$(cat secret.txt); echo $X > copie");
    run.execute("for f in secret.txt copie; do cat $f; done | grep -c s3cret");
    const r = MissionRun.restore(def, JSON.parse(JSON.stringify(run.actions())), AT);
    const vfs = r.session.world.attacker.vfs;
    expect(vfs.read("/home/recrue/copie")).toBe("s3cret\n");
    expect(vfs.read("/home/recrue/copie")).toBe(run.session.world.attacker.vfs.read("/home/recrue/copie"));
    expect(r.events.all()).toEqual(run.events.all());
    expect(r.session.env.get("X")).toBe("s3cret");
  });

  it("!! : la ligne développée est journalisée (le rejeu ne dépend pas de l'historique)", () => {
    const run = new MissionRun(def, AT);
    run.execute("echo a");
    // Ligne prise en charge par l'interface (script) : dans l'historique, mais jamais journalisée.
    run.session.history.push("ls ~/scripts");
    expect(run.execute("!-2")).toMatchObject({ stdout: "a\n", stderr: "echo a" });
    expect(run.execute("!99")).toMatchObject({ stderr: "bash: !99: event not found", exitCode: 1 });
    expect(run.actions()).toEqual([
      { type: "cmd", line: "echo a" },
      { type: "cmd", line: "echo a" },
    ]);
    const r = MissionRun.restore(def, run.actions(), AT);
    expect(r.events.all()).toEqual(run.events.all());
  });

  it("rejeu : une ligne journalisée n'est jamais redéveloppée (sauvegardes d'avant !!)", () => {
    const r = MissionRun.restore(def, [{ type: "cmd", line: "echo a" }, { type: "cmd", line: "echo !!" }], AT);
    expect(r.transcript()[1].output.stdout).toBe("!!\n");
  });
});

describe("restore : budget", () => {
  it("shouldStop interrompt le rejeu avec ReplayBudgetError", () => {
    const actions = [{ type: "cmd" as const, line: "ls" }, { type: "cmd" as const, line: "ls" }];
    let n = 0;
    expect(() => MissionRun.restore(def, actions, { ...AT, shouldStop: () => n++ >= 1 })).toThrow(ReplayBudgetError);
  });

  it(
    "grep à DFA coûteux sur des lignes pseudo-aléatoires : le rejeu s'arrête peu après l'échéance (test de fumée)",
    () => {
      // Générateur déterministe (xorshift32) : blocs alphanumériques de 480 caractères saisis par l'attaquant.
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
      const lines = ["echo > nl"];
      const parts: string[] = [];
      for (let b = 1; b <= 32; b++) {
        lines.push(`echo -n ${Array.from({ length: 480 }, () => A[rnd() % 62]).join("")} > r${b}`);
        parts.push(`r${b}`);
        if (b % 4 === 0) parts.push("nl"); // lignes d'environ 1 920 caractères
      }
      lines.push(`cat ${parts.join(" ")} > L`, `cat ${Array(16).fill("L").join(" ")} > G`);
      const P = "[A-Za-z](\\B*.){49}[^A-Za-z0-9]";
      lines.push(...Array(3).fill(`grep -E '${P}' G G G G`));
      const actions = lines.map((line) => ({ type: "cmd" as const, line }));
      expect(actions.every((a) => a.line.length <= 500)).toBe(true);

      let last = performance.now();
      let maxGap = 0;
      const t0 = performance.now();
      const deadline = Date.now() + 1000;
      const shouldStop = () => {
        const now = performance.now();
        maxGap = Math.max(maxGap, now - last);
        last = now;
        return Date.now() > deadline;
      };
      expect(() => MissionRun.restore(def, actions, { ...AT, keepTranscript: false, shouldStop })).toThrow(ReplayBudgetError);
      // Temps réel : bornes vérifiées dans le projet perf seulement ; la propriété exacte (contrôle avant
      // chaque ligne lue) est testée de façon déterministe dans text.test.ts.
      expectQuick(performance.now() - t0, 1000 + 2500);
      expectQuick(maxGap, 2500);
    },
    30_000,
  );

  it("keepTranscript:false ne conserve pas les sorties", () => {
    const run = MissionRun.restore(def, [{ type: "cmd", line: "ls" }], { ...AT, keepTranscript: false });
    expect(run.transcript()).toHaveLength(0);
    expect(run.actions()).toHaveLength(1);
  });
});

describe("restore : actions inconnues (sauvegarde d'une version plus récente)", () => {
  it("conserve l'action inconnue telle quelle dans actions(), sans effet sur la partie", () => {
    const foreign = { type: "fix", file: "/etc/nginx.conf", patch: { line: 3 } };
    const saved = [{ type: "cmd", line: "nmap 10.10.0.10" }, foreign, { type: "hint" }] as const;
    const run = MissionRun.restore(def, saved, AT);
    expect(run.actions()).toEqual(saved);
    expect(JSON.parse(JSON.stringify(run.actions()))).toEqual(saved);
    expect(run.objectives()[0].done).toBe(true);
    expect(run.hintsUsed()).toBe(1);
    // Une nouvelle commande s'ajoute après : une nouvelle sauvegarde ne tronque rien.
    run.execute("whoami");
    expect(run.actions()).toEqual([...saved, { type: "cmd", line: "whoami" }]);
  });

  it("conserve tel quel un élément de type connu mais mal formé (sans l'exécuter)", () => {
    const broken = { type: "cmd", line: 42 };
    const run = MissionRun.restore(def, [broken], AT);
    expect(run.actions()).toEqual([broken]);
    expect(run.session.history).toEqual([]);
  });
});

describe("indices", () => {
  it("un indice refusé (aucun objectif courant) n'est pas journalisé", () => {
    const run = new MissionRun(def, AT);
    run.execute("nmap 10.10.0.10");
    run.execute("submit CYBERLAB{test}");
    const before = [...run.actions()];
    expect(run.requestHint()).toBeNull();
    expect(run.actions()).toEqual(before);
    expect(MissionRun.restore(def, [...before, { type: "hint" }], AT).actions()).toEqual(before);
  });
});

describe("transcript", () => {
  it("ne garde que les entrées depuis le dernier clear", () => {
    const run = new MissionRun(def, AT);
    run.execute("whoami");
    run.execute("clear");
    run.execute("pwd");
    expect(run.transcript().map((e) => e.line)).toEqual(["pwd"]);
    expect(run.actions()).toHaveLength(3);
  });

  it("est plafonné à MAX_TRANSCRIPT_ENTRIES entrées (les plus anciennes sont retirées)", () => {
    const n = MAX_TRANSCRIPT_ENTRIES + 5;
    const run = MissionRun.restore(
      def,
      Array.from({ length: n }, (_, i) => ({ type: "cmd" as const, line: `echo ${i}` })), AT
    );
    expect(run.transcript()).toHaveLength(MAX_TRANSCRIPT_ENTRIES);
    expect(run.transcript()[0].line).toBe("echo 5");
    expect(run.transcript().at(-1)?.line).toBe(`echo ${n - 1}`);
    expect(run.actions()).toHaveLength(n);
  });
});

describe("scripts", () => {
  const netDef: MissionDefinition = {
    ...def,
    objectives: [
      {
        id: "scanner",
        label: "scanner",
        isDone: (ev) => ev.some((e) => e.type === "port_discovered" && e.host === "10.10.0.10" && e.port === 80),
        hints: ["h1", "h2", "h3"],
      },
      {
        id: "visiter",
        label: "visiter",
        isDone: (ev) => ev.some((e) => e.type === "http_request" && e.path === "/" && e.status === 200),
        hints: ["v1", "v2", "v3"],
      },
    ],
  };
  const tcp80: NetCall = { kind: "tcp", host: "10.10.0.10", port: 80 };
  const getRoot: NetCall = {
    kind: "http",
    host: "10.10.0.10",
    port: 80,
    method: "GET",
    path: "/",
    headers: { Host: "10.10.0.10" },
    body: "",
  };

  function scripted() {
    const run = new MissionRun(netDef, AT);
    run.beginScript("python", "scan.py");
    expect(run.netCall(tcp80)).toEqual({ ok: true });
    expect(run.netCall(getRoot)).toMatchObject({ ok: true, status: 200 });
    run.endScript({ stdout: "80 ouvert\n", stderr: "", exitCode: 0 });
    return run;
  }

  it("beginScript + deux netCall + endScript : objectifs faits, action script enregistrée", () => {
    const run = scripted();
    expect(run.objectives().map((o) => o.done)).toEqual([true, true]);
    expect(run.actions()).toEqual([
      { type: "script", lang: "python", file: "scan.py", calls: [tcp80, getRoot], stdout: "80 ouvert\n", stderr: "", exitCode: 0 },
    ]);
    expect(run.transcript()).toEqual([
      {
        prompt: "recrue@kali:~$ ",
        line: "python scan.py",
        output: { stdout: "80 ouvert\n", stderr: "", exitCode: 0, clear: false },
      },
    ]);
  });

  it("subscribe est aussi notifié à la fin d'un script, une fois l'action journalisée", () => {
    const run = new MissionRun(netDef, AT);
    const seen: number[] = [];
    const off = run.subscribe(() => seen.push(run.actions().length));
    run.beginScript("js", "a.js");
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    expect(seen).toEqual([1]);
    off();
    run.beginScript("js", "a.js");
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    expect(seen).toEqual([1]);
  });

  it("scriptRunning() vaut vrai entre beginScript et endScript", () => {
    const run = new MissionRun(netDef, AT);
    expect(run.scriptRunning()).toBe(false);
    run.beginScript("python", "a.py");
    expect(run.scriptRunning()).toBe(true);
    run.endScript({ stdout: "", stderr: "", exitCode: 130 });
    expect(run.scriptRunning()).toBe(false);
  });

  it("restore reproduit les objectifs en rejouant les appels, sans exécuter de code", () => {
    const run = scripted();
    const saved = JSON.parse(JSON.stringify(run.actions()));
    const r = MissionRun.restore(netDef, saved, AT);
    expect(r.objectives()).toEqual(run.objectives());
    expect(r.events.all()).toEqual(run.events.all());
    expect(r.actions()).toEqual(run.actions());
    expect(r.transcript()).toEqual(run.transcript());
  });

  it("un script JS apparaît comme « node <fichier> »", () => {
    const run = new MissionRun(netDef, AT);
    run.beginScript("js", "outils/scan.js");
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    expect(run.transcript()[0].line).toBe("node outils/scan.js");
    expect(run.actions()[0]).toMatchObject({ type: "script", lang: "js", calls: [] });
  });

  it("le 501e appel d'un script renvoie limit, sans être enregistré", () => {
    const run = new MissionRun(netDef, AT);
    run.beginScript("python", "spam.py");
    for (let i = 0; i < 500; i++) expect(run.netCall({ kind: "tcp", host: "10.10.0.10", port: 22 }).ok).toBe(true);
    const r = run.netCall(tcp80);
    expect(r).toEqual({ ok: false, error: "limit", message: "CyberLab : limite de 500 requêtes par script" });
    expect(run.objectives()[0].done).toBe(false);
    run.endScript({ stdout: "", stderr: "", exitCode: 1 });
    expect((run.actions()[0] as { calls: unknown[] }).calls).toHaveLength(500);
    // Le script suivant repart de zéro.
    run.beginScript("python", "spam.py");
    expect(run.netCall(tcp80)).toEqual({ ok: true });
  });

  it("au plus 5 000 appels enregistrés par partie, y compris après restauration", () => {
    const run = new MissionRun(netDef, AT);
    for (let s = 0; s < 10; s++) {
      run.beginScript("python", "spam.py");
      for (let i = 0; i < 500; i++) run.netCall({ kind: "tcp", host: "10.10.0.10", port: 22 });
      run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    }
    const r = MissionRun.restore(netDef, run.actions(), AT);
    for (const m of [run, r]) {
      m.beginScript("python", "encore.py");
      expect(m.netCall(tcp80)).toMatchObject({ ok: false, error: "limit" });
      m.endScript({ stdout: "", stderr: "", exitCode: 0 });
    }
  });

  it("un appel invalide ou trop gros est refusé sans être enregistré", () => {
    const run = new MissionRun(netDef, AT);
    run.beginScript("python", "x.py");
    expect(run.netCall({ ...getRoot, body: "x".repeat(10_000) })).toMatchObject({ ok: false, error: "limit" });
    expect(run.netCall({ kind: "tcp", host: "10.10.0.10", port: 0 })).toMatchObject({ ok: false, error: "limit" });
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    expect(run.actions()[0]).toMatchObject({ calls: [] });
    expect(run.events.all()).toEqual([]);
  });

  it("n'enregistre que les champs connus d'un appel", () => {
    const run = new MissionRun(netDef, AT);
    run.beginScript("python", "x.py");
    run.netCall({ ...tcp80, extra: "ignoré" } as NetCall);
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    expect(run.actions()[0]).toMatchObject({ calls: [tcp80] });
  });

  it("sortie de 30 000 caractères tronquée avec [sortie tronquée]", () => {
    const run = new MissionRun(netDef, AT);
    run.beginScript("python", "bavard.py");
    run.endScript({ stdout: "a".repeat(30_000), stderr: "e".repeat(30_000), exitCode: 0 });
    const action = run.actions()[0] as { stdout: string; stderr: string };
    for (const text of [action.stdout, action.stderr]) {
      expect(text.length).toBeLessThanOrEqual(MAX_SCRIPT_OUTPUT);
      expect(text.endsWith("[sortie tronquée]\n")).toBe(true);
    }
    expect(run.transcript()[0].output.stdout).toBe(action.stdout);
  });

  it("le journal des scripts reste sous MAX_RUN_SCRIPT_CHARS (sorties réduites, puis appels refusés)", () => {
    const run = new MissionRun(netDef, AT);
    const bigCall: NetCall = { ...getRoot, method: "POST", body: "x".repeat(MAX_NET_CALL_CHARS - 200) };
    let refused = false;
    for (let s = 0; s < 400 && !refused; s++) {
      run.beginScript("python", "gros.py");
      for (let i = 0; i < 10 && !refused; i++) refused = !run.netCall(bigCall).ok;
      run.endScript({ stdout: "\u0001".repeat(30_000), stderr: "é".repeat(30_000), exitCode: 0 });
    }
    expect(refused).toBe(true);
    const total = run
      .actions()
      .filter((a) => a.type === "script")
      .reduce((n, a) => n + JSON.stringify(a).length, 0);
    expect(total).toBeLessThanOrEqual(MAX_RUN_SCRIPT_CHARS);
  });

  it("chemin de fichier invalide, script imbriqué ou appel hors script : erreur de programmation", () => {
    const run = new MissionRun(netDef, AT);
    expect(() => run.netCall(tcp80)).toThrow();
    expect(() => run.beginScript("python", "../x.py")).toThrow();
    expect(() => run.beginScript("python", "x.js")).toThrow();
    expect(() => run.endScript({ stdout: "", stderr: "", exitCode: 0 })).toThrow();
    run.beginScript("python", "a.py");
    expect(() => run.beginScript("python", "b.py")).toThrow();
  });

  it("restore : shouldStop vérifié entre les appels d'un script", () => {
    const run = new MissionRun(netDef, AT);
    run.beginScript("python", "scan.py");
    for (let i = 0; i < 5; i++) run.netCall(tcp80);
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    let checks = 0;
    expect(() => MissionRun.restore(netDef, run.actions(), { ...AT, shouldStop: () => ++checks > 3 })).toThrow(ReplayBudgetError);
    expect(checks).toBe(4);
  });

  it("pendant un script, commandes et indices sont refusés sans être journalisés ; restore = partie", () => {
    const run = new MissionRun(netDef, AT);
    run.execute("whoami");
    run.beginScript("js", "scan.js");
    run.netCall(tcp80);
    const refused = run.execute("curl http://10.10.0.10/");
    expect(refused).toEqual({
      stdout: "",
      stderr: "(CyberLab) un script est en cours d'exécution — attends sa fin ou arrête-le (Ctrl+C).",
      exitCode: 1,
      clear: false,
    });
    expect(run.requestHint()).toBeNull();
    expect(run.execute("hint").exitCode).toBe(1);
    expect(run.hintsUsed()).toBe(0);
    // La commande refusée n'a rien fait : « visiter » n'est pas atteint par elle.
    expect(run.objectives().map((o) => o.done)).toEqual([true, false]);
    run.netCall(getRoot);
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    expect(run.actions().map((a) => a.type)).toEqual(["cmd", "script"]);
    expect(run.transcript().map((e) => e.line)).toEqual(["whoami", "node scan.js"]);

    // Après le script, tout refonctionne.
    expect(run.requestHint()).toBeNull(); // objectifs déjà faits : aucun indice
    expect(run.execute("whoami").exitCode).toBe(0);

    const r = MissionRun.restore(netDef, JSON.parse(JSON.stringify(run.actions())), AT);
    expect(r.events.all()).toEqual(run.events.all());
    expect(r.objectives()).toEqual(run.objectives());
    expect(r.hintsUsed()).toBe(run.hintsUsed());
    expect(r.actions()).toEqual(run.actions());
  });

  it("pendant un script, une ligne vide reste sans effet (ni refus ni journal) ; une commande imbriquée n'est pas journalisée", () => {
    const run = new MissionRun(netDef, AT);
    run.beginScript("js", "scan.js");
    expect(run.execute("   ")).toMatchObject({ exitCode: 0, stderr: "" });
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    // « hint » (commande) demande l'indice de l'intérieur : une seule action journalisée, la commande.
    run.execute("hint");
    expect(run.actions().map((a) => a.type)).toEqual(["script", "cmd"]);
    expect(run.hintsUsed()).toBe(1);
  });

  it("pendant un script, un indice demandé n'est pas journalisé (ordre du rejeu identique)", () => {
    const run = new MissionRun(netDef, AT);
    run.beginScript("python", "a.py");
    expect(run.requestHint()).toBeNull();
    run.netCall(tcp80);
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    const hint = run.requestHint();
    expect(hint?.objectiveLabel).toBe("visiter");
    const r = MissionRun.restore(netDef, run.actions(), AT);
    expect(r.events.all()).toEqual(run.events.all());
    expect(run.actions().map((a) => a.type)).toEqual(["script", "hint"]);
  });

  it("restore : action script mal formée conservée telle quelle, sans effet", () => {
    const broken = { type: "script", lang: "python", file: "x.py", calls: [{ kind: "ftp" }], stdout: "", stderr: "", exitCode: 0 };
    const r = MissionRun.restore(netDef, [broken], AT);
    expect(r.actions()).toEqual([broken]);
    expect(r.events.all()).toEqual([]);
  });
});

describe("sessions interactives (ssh)", () => {
  const sshDef: MissionDefinition = { ...def, createWorld: (clock) => makeSshWorld(sshPublicKey(TEST_PRIVATE_KEY)!, clock) };

  it("le mot de passe est journalisé (rejeu) mais n'apparaît jamais dans le transcript", () => {
    const run = new MissionRun(sshDef, AT);
    run.execute("ssh admin@10.10.0.10");
    run.execute("yes");
    expect(run.execute("mauvais-mdp").masked).toBe(true);
    run.execute("S3cret!");
    run.execute("whoami");
    expect(run.actions()).toEqual([
      { type: "cmd", line: "ssh admin@10.10.0.10" },
      { type: "cmd", line: "yes" },
      { type: "cmd", line: "mauvais-mdp" },
      { type: "cmd", line: "S3cret!" },
      { type: "cmd", line: "whoami" },
    ]);
    const t = run.transcript();
    expect(t.map((e) => [e.prompt, e.line])).toEqual([
      ["recrue@kali:~$ ", "ssh admin@10.10.0.10"],
      ["Are you sure you want to continue connecting (yes/no/[fingerprint])? ", "yes"],
      ["admin@10.10.0.10's password: ", ""],
      ["admin@10.10.0.10's password: ", ""],
      ["admin@web01:~$ ", "whoami"],
    ]);
    expect(JSON.stringify(t)).not.toContain("S3cret!");
    expect(JSON.stringify(t)).not.toContain("mauvais-mdp");
  });

  it("une ligne vide pendant un mode est journalisée (elle compte comme un essai)", () => {
    const run = new MissionRun(sshDef, AT);
    run.execute("ssh admin@10.10.0.10");
    run.execute("yes");
    run.execute("");
    expect(run.actions()).toEqual([
      { type: "cmd", line: "ssh admin@10.10.0.10" },
      { type: "cmd", line: "yes" },
      { type: "cmd", line: "" },
    ]);
    // Hors mode, une ligne vide n'est toujours pas journalisée.
    run.interrupt();
    run.execute("");
    expect(run.actions()).toHaveLength(4);
  });

  it("interrupt : journalisé seulement si un mode est actif ; restore reproduit l'état", () => {
    const run = new MissionRun(sshDef, AT);
    expect(run.interrupt()).toEqual({ stdout: "", stderr: "", exitCode: 0, clear: false });
    expect(run.actions()).toEqual([]);
    run.execute("ssh admin@10.10.0.10");
    run.execute("yes");
    run.interrupt();
    expect(run.session.prompt()).toBe("recrue@kali:~$ ");
    run.execute("ssh admin@10.10.0.10");
    run.execute("S3cret!");
    run.execute("cat notes.txt");
    run.execute("ssh dba@db01.test.local");
    expect(run.actions().map((a) => a.type)).toEqual(["cmd", "cmd", "interrupt", "cmd", "cmd", "cmd", "cmd"]);
    expect(run.transcript()[2]).toMatchObject({ prompt: "admin@10.10.0.10's password: ", line: "^C" });

    const r = MissionRun.restore(sshDef, run.actions(), AT);
    expect(r.session.prompt()).toBe(run.session.prompt());
    expect(r.session.prompt()).toBe("Are you sure you want to continue connecting (yes/no/[fingerprint])? ");
    expect(r.session.currentHost.ip).toBe("10.10.0.10");
    expect(r.events.all()).toEqual(run.events.all());
    expect(r.transcript()).toEqual(run.transcript());
    expect(r.actions()).toEqual(run.actions());
    r.execute("yes");
    expect(r.session.inputMasked()).toBe(true);
    r.execute("Db01-pass");
    expect(r.session.prompt()).toBe("dba@db01:~$ ");
  });

  it("script refusé pendant un programme interactif ou sur une machine distante (moteur)", () => {
    const run = new MissionRun(sshDef, AT);
    expect(run.scriptBlocked()).toBeNull();
    run.execute("ssh admin@10.10.0.10");
    expect(run.scriptBlocked()).toBe(SCRIPT_DURING_MODE_MESSAGE);
    expect(() => run.beginScript("python", "a.py")).toThrow(SCRIPT_DURING_MODE_MESSAGE);
    expect(run.scriptRunning()).toBe(false);
    run.execute("yes");
    run.execute("S3cret!");
    expect(run.scriptBlocked()).toBe(SCRIPT_REMOTE_MESSAGE);
    expect(() => run.beginScript("js", "a.js")).toThrow(SCRIPT_REMOTE_MESSAGE);
    run.execute("exit");
    expect(run.scriptBlocked()).toBeNull();
    run.beginScript("python", "a.py");
    // Pendant un script : aucun mode ne peut s'ouvrir (commandes refusées), Ctrl+C ne journalise rien.
    run.interrupt();
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    expect(run.actions().map((a) => a.type)).toEqual(["cmd", "cmd", "cmd", "cmd", "script"]);
  });
});

describe("P7-R10 : journal plein, flag et indices toujours gardés", () => {
  const filled = (n: number) => {
    const run = new MissionRun(def, AT);
    for (let i = 0; i < n; i++) run.events.emit({ type: "host_discovered", host: `h${i}` });
    return run;
  };

  for (const n of [MAX_EVENTS - 1, MAX_EVENTS]) {
    it(`submit d'un flag correct avec ${n} événements ordinaires : capturé, « Flag valide » seulement si enregistré`, () => {
      const run = filled(n);
      const r = run.execute("submit CYBERLAB{test}");
      expect(r.stdout).toBe("[+] Flag valide ! Mission accomplie.");
      expect(run.events.all()).toContainEqual({ type: "flag_submitted", correct: true });
      expect(run.phase()).toBe("captured");
      expect(run.events.full()).toBe(true);
      expect(run.execute("echo hi")).toMatchObject({ stdout: "", stderr: EVENT_LIMIT_MESSAGE, exitCode: 1 });
      // Avec une substitution ou dans une liste, même submit est refusé (aucune autre commande ne tourne).
      expect(run.execute("submit $(echo CYBERLAB{test})").stderr).toBe(EVENT_LIMIT_MESSAGE);
      expect(run.execute("submit x; echo y").stderr).toBe(EVENT_LIMIT_MESSAGE);
    });
  }

  it("indices demandés par l'interface au plafond : hintsUsed et niveau augmentent ; hint au terminal aussi", () => {
    const run = filled(MAX_EVENTS);
    expect(run.requestHint()?.level).toBe(1);
    expect(run.requestHint()?.level).toBe(2);
    expect(run.hintsUsed()).toBe(2);
    expect(run.execute("hint").exitCode).toBe(0);
    expect(run.hintsUsed()).toBe(3);
    // Mauvais flags répétés : chacun reste journalisé.
    run.execute("submit faux");
    run.execute("submit faux");
    expect(run.events.all().filter((e) => e.type === "flag_submitted")).toHaveLength(2);
  });
});
