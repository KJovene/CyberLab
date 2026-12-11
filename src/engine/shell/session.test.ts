import { describe, expect, it } from "vitest";
import { vi } from "vitest";
import { makeSession, makeTestWorld } from "../testing/fixtures";
import type { ShellMode } from "./modes";
import type { ShellSession } from "./session";

describe("ShellSession", () => {
  it("prompt", () => {
    const s = makeSession();
    expect(s.prompt()).toBe("recrue@kali:~$ ");
    s.execute("cd /etc");
    expect(s.prompt()).toBe("recrue@kali:/etc$ ");
    // Sous le dossier personnel : « ~ » en tête, comme \w de bash ; un nom qui commence pareil n'est pas abrégé.
    s.execute("mkdir -p ~/a/b");
    s.world.attacker.vfs.mkdirp("/home/recrue2");
    s.execute("cd ~/a/b");
    expect(s.prompt()).toBe("recrue@kali:~/a/b$ ");
    s.execute("cd /home/recrue2");
    expect(s.prompt()).toBe("recrue@kali:/home/recrue2$ ");
  });

  it("commande inconnue", () => {
    const r = makeSession().execute("foo");
    expect(r.stderr).toBe("bash: foo: command not found\n(CyberLab) Tape « help » pour voir les commandes disponibles.");
    expect(r.exitCode).toBe(127);
  });

  it("ligne vide", () => {
    const s = makeSession();
    expect(s.execute("")).toEqual({ stdout: "", stderr: "", exitCode: 0, clear: false });
    expect(s.history).toEqual([]);
  });

  it("erreur de parseur", () => {
    const r = makeSession().execute('echo "abc');
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain("unexpected EOF");
  });

  it("redirection puis lecture", () => {
    const s = makeSession();
    expect(s.execute("cat notes/todo.txt > copie.txt").stdout).toBe("");
    expect(s.execute("cat copie.txt").stdout).toBe("scanner\nvisiter\n");
  });

  it("redirection >> ajoute, > seul tronque, erreurs de cible", () => {
    const s = makeSession();
    s.execute("cat mission.txt > a.txt");
    s.execute("cat mission.txt >> a.txt");
    expect(s.execute("cat a.txt").stdout).toBe("BienvenueBienvenue");
    s.execute("> a.txt");
    expect(s.execute("cat a.txt").stdout).toBe("");
    expect(s.execute("cat mission.txt > nope/x")).toMatchObject({ stderr: "bash: nope/x: No such file or directory", exitCode: 1 });
    expect(s.execute("cat mission.txt > notes")).toMatchObject({ stderr: "bash: notes: Is a directory", exitCode: 1 });
  });

  it("pipeline: stdout devient stdin, code du dernier", () => {
    const s = makeSession();
    expect(s.execute("cat notes/todo.txt | cat").stdout).toBe("scanner\nvisiter\n");
    expect(s.execute("cat absent | cat")).toMatchObject({ stderr: "cat: absent: No such file or directory", exitCode: 0 });
  });

  it("émet file_read et command_run", () => {
    const s = makeSession();
    s.execute("cat ~/mission.txt");
    expect(s.events.some((e) => e.type === "file_read" && e.host === "10.10.0.2" && e.path === "/home/recrue/mission.txt")).toBe(true);
    expect(s.events.some((e) => e.type === "command_run" && e.name === "cat")).toBe(true);
  });

  it("une commande qui lève une exception ne casse pas la session", () => {
    const s = makeSession();
    s.registry.register({
      name: "boom",
      summary: "",
      manual: { synopsis: [], description: [], examples: [] },
      run() {
        throw new RangeError("trop gros");
      },
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = s.execute("boom | cat");
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
    expect(r.stderr).toBe("boom: erreur interne du simulateur (CyberLab)");
    expect(r.exitCode).toBe(0); // code du dernier maillon (cat)
    expect(s.execute("boom").exitCode).toBe(1);
    expect(s.execute("pwd").stdout).toBe("/home/recrue\n");
  });

  it("formes non simulées : message sur stderr, code 2, rien n'est exécuté", () => {
    const s = makeSession();
    for (const line of ["cd /tmp; while x", "cd /tmp; if x", "cd /tmp &", "cd /tmp <<< x"]) {
      expect(s.execute(line)).toMatchObject({ stdout: "", exitCode: 2 });
      expect(s.execute(line).stderr).toContain("(CyberLab)");
    }
    expect(s.cwd).toBe("/home/recrue");
    expect(s.history).toHaveLength(8);
    expect(s.execute('echo "a;b"').stdout).toBe("a;b\n");
    expect(s.execute("echo '$HOME'").stdout).toBe("$HOME\n");
  });

  describe("modes interactifs", () => {
    /** Mode factice : répète les lignes, se ferme sur « fin » ; masqué si demandé. */
    function echoMode(seen: string[], opts: { masked?: boolean; onInterrupt?: () => ReturnType<ShellSession["execute"]> } = {}): ShellMode {
      return {
        prompt: () => "écho> ",
        masked: opts.masked,
        handle(line, session) {
          seen.push(line);
          if (line === "fin") session.popMode();
          return { stdout: `[${line}]\n`, stderr: "", exitCode: 0, clear: false };
        },
        onInterrupt: opts.onInterrupt,
      };
    }

    it("pile : invite du mode courant, lignes (vides comprises) passées au mode, hors historique", () => {
      const s = makeSession();
      const seen: string[] = [];
      s.pushMode(echoMode(seen));
      expect(s.inMode()).toBe(true);
      expect(s.prompt()).toBe("écho> ");
      expect(s.execute("ls | grep x").stdout).toBe("[ls | grep x]\n");
      expect(s.execute("").stdout).toBe("[]\n");
      expect(s.execute("fin").stdout).toBe("[fin]\n");
      expect(seen).toEqual(["ls | grep x", "", "fin"]);
      expect(s.inMode()).toBe(false);
      expect(s.prompt()).toBe("recrue@kali:~$ ");
      expect(s.history).toEqual([]);
    });

    it("saisie masquée : signalée par la sortie et par inputMasked()", () => {
      const s = makeSession();
      s.pushMode(echoMode([], { masked: true }));
      expect(s.inputMasked()).toBe(true);
      expect(s.execute("secret").masked).toBe(true);
      const last = s.execute("fin");
      expect(last.masked).toBeUndefined();
      expect(s.inputMasked()).toBe(false);
      const pwd = s.execute("pwd");
    expect(pwd).toMatchObject({ stdout: "/home/recrue\n", stderr: "", exitCode: 0, clear: false });
    expect(pwd.masked).toBeUndefined();
    });

    it("interrupt : sans mode, sans effet ; par défaut dépile le mode ; onInterrupt décide sinon", () => {
      const s = makeSession();
      expect(s.interrupt()).toEqual({ stdout: "", stderr: "", exitCode: 0, clear: false });
      s.pushMode(echoMode([]));
      s.pushMode(echoMode([], { masked: true }));
      expect(s.interrupt()).toEqual({ stdout: "", stderr: "", exitCode: 130, clear: false });
      expect(s.inMode()).toBe(true);
      expect(s.inputMasked()).toBe(false);
      s.popMode();
      s.pushMode(echoMode([], { onInterrupt: () => ({ stdout: "\n", stderr: "", exitCode: 0, clear: false }) }));
      expect(s.interrupt().stdout).toBe("\n");
      expect(s.inMode()).toBe(true);
    });

    it("un mode qui lève une exception est retiré, la session reste utilisable", () => {
      const s = makeSession();
      s.pushMode({
        prompt: () => "x> ",
        handle() {
          throw new RangeError("bogue");
        },
      });
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(s.execute("a")).toMatchObject({ stderr: "erreur interne du simulateur (CyberLab)", exitCode: 1 });
      spy.mockRestore();
      expect(s.inMode()).toBe(false);
      expect(s.execute("pwd").stdout).toBe("/home/recrue\n");
    });

    it("hôtes : pushHost/popHost, cwd, home et user suivent l'hôte courant ; l'attaquant ne se dépile pas", () => {
      const s = makeSession();
      const target = s.world.hosts[1];
      expect(s.remote).toBe(false);
      s.pushHost({ host: target, user: "root", home: "/root", cwd: "/var/www/html", label: "10.10.0.10" });
      expect(s.remote).toBe(true);
      expect(s.currentHost).toBe(target);
      expect(s.prompt()).toBe("root@web01:/var/www/html# ");
      expect(s.execute("ls").stdout).toBe("index.html\n");
      expect(s.execute("id").stdout).toBe("uid=0(root) gid=0(root) groups=0(root)\n");
      expect(s.popHost()?.label).toBe("10.10.0.10");
      expect(s.popHost()).toBeNull();
      expect(s.currentHost).toBe(s.world.attacker);
      expect(s.cwd).toBe("/home/recrue");
    });
  });
});

describe("fichiers surveillés par la mission (P7-R28)", () => {
  const matched = (s: ReturnType<typeof makeSession>) => s.events.all().filter((e) => e.type === "file_matched");

  it("le contenu final de la ligne qui a écrit le fichier est testé ; file_matched si le test passe", () => {
    const world = makeTestWorld();
    world.attacker.watches = [{ path: "/home/recrue/rapport.txt", check: "rapport", test: (c) => c.split("\n")[0] === "ok" }];
    const s = makeSession(world);
    s.execute("echo non > rapport.txt");
    s.execute("touch rapport.txt");
    expect(matched(s)).toEqual([]);
    // Le fichier est créé (vide) à l'ouverture de la redirection : le test voit le contenu de fin de ligne.
    s.execute("printf 'ok\\na\\n' | sort > rapport.txt");
    expect(matched(s)).toEqual([]);
    s.execute("printf 'ok\\na\\n' | sort -r > rapport.txt");
    expect(matched(s)).toEqual([{ type: "file_matched", host: "10.10.0.2", path: "/home/recrue/rapport.txt", check: "rapport" }]);
    // Écrit puis supprimé dans la même ligne : rien à tester.
    s.execute("echo ok > rapport.txt; rm rapport.txt");
    expect(matched(s)).toHaveLength(1);
    // Un autre fichier n'est pas surveillé.
    s.execute("echo ok > autre.txt");
    expect(matched(s)).toHaveLength(1);
  });

  it("absent: true : la disparition du fichier émet aussi file_matched ; supprimé puis remis tel quel sur la même ligne, rien", () => {
    let now = new Date("2026-12-08T13:32:00Z").getTime();
    const world = makeTestWorld(() => new Date(now));
    world.attacker.vfs.write("/home/recrue/plan.txt", "v1\n");
    world.attacker.watches = [{ path: "/home/recrue/plan.txt", check: "abime", test: (c) => c !== "v1\n", absent: true }];
    const s = makeSession(world);
    now += 1000;
    s.execute("mv plan.txt /tmp/p; mv /tmp/p plan.txt");
    expect(matched(s)).toEqual([]);
    now += 1000;
    s.execute("rm plan.txt");
    expect(matched(s)).toEqual([{ type: "file_matched", host: "10.10.0.2", path: "/home/recrue/plan.txt", check: "abime" }]);
    now += 1000;
    s.execute("echo v1 > plan.txt");
    expect(matched(s)).toHaveLength(1);
  });

  it("script: un script lancé à l'invite qui écrit lui-même un contenu juste émet file_matched (son test), juste avant script_ended", () => {
    let now = new Date("2026-12-08T13:32:00Z").getTime();
    const world = makeTestWorld(() => new Date(now));
    world.attacker.watches = [{ path: "/home/recrue/r.txt", check: "r", test: (c) => c.includes("ok"), script: "r-script" }];
    const s = makeSession(world);
    const w = world.attacker.vfs;
    w.write("/home/recrue/ecrit.sh", "echo ok > ~/r.txt\n", { cred: s.cred });
    w.write("/home/recrue/sortie.sh", "echo ok\n", { cred: s.cred });
    w.write("/home/recrue/rien.sh", "echo rien\n", { cred: s.cred });
    w.write("/home/recrue/ajoute.sh", "echo fini >> ~/r.txt\n", { cred: s.cred });
    const scriptMatches = () => s.events.all().filter((e) => e.type === "file_matched" && e.check === "r-script").length;
    s.execute("bash ecrit.sh");
    expect(scriptMatches()).toBe(1);
    const all = s.events.all();
    const at = all.findIndex((e) => e.type === "file_matched" && e.check === "r-script");
    expect(all[at + 1]).toMatchObject({ type: "script_ended", path: "/home/recrue/ecrit.sh" });
    // Le test ordinaire, lui, passe en fin de ligne.
    expect(all.at(-1)).toMatchObject({ type: "file_matched", check: "r" });
    // Relancé à une action suivante, même contenu réécrit : compté de nouveau.
    now += 1000;
    s.execute("bash ecrit.sh");
    expect(scriptMatches()).toBe(2);
    // La sortie du script redirigée par sa propre commande : le contenu vient du script.
    now += 1000;
    s.execute("rm r.txt; bash sortie.sh > r.txt");
    expect(scriptMatches()).toBe(3);
    // Contenu juste déjà là, puis script qui n'écrit rien d'utile : ni lancé seul, ni en ajoutant.
    now += 1000;
    s.execute("echo ok > r.txt");
    now += 1000;
    s.execute("bash rien.sh; bash ajoute.sh; bash rien.sh | tee -a r.txt; bash rien.sh | touch r.txt");
    now += 1000;
    s.execute("bash sortie.sh > /dev/null; echo ok >> r.txt");
    expect(scriptMatches()).toBe(3);
    // Un script imbriqué ne compte que pour le script lancé à l'invite (une seule fois).
    w.write("/home/recrue/tout.sh", "bash ecrit.sh\n", { cred: s.cred });
    now += 1000;
    s.execute("rm r.txt; bash tout.sh");
    expect(scriptMatches()).toBe(4);
  });

  it("réécrit à une action suivante avec le même contenu : testé de nouveau (date de modification changée)", () => {
    let now = new Date("2026-12-08T13:32:00Z").getTime();
    const world = makeTestWorld(() => new Date(now));
    world.attacker.watches = [{ path: "/home/recrue/rapport.txt", check: "rapport", test: (c) => c === "ok\n" }];
    const s = makeSession(world);
    s.execute("echo ok > rapport.txt");
    expect(matched(s)).toHaveLength(1);
    now += 1000;
    // Lu sans être réécrit : rien de nouveau.
    s.execute("cat rapport.txt; echo ok > autre.txt");
    expect(matched(s)).toHaveLength(1);
    now += 1000;
    // Réécrit, même contenu (par une autre commande) : un nouvel événement, que la mission attribue à son auteur.
    s.execute("cp autre.txt rapport.txt");
    expect(matched(s)).toHaveLength(2);
    now += 1000;
    s.execute("echo non > rapport.txt");
    now += 1000;
    s.execute("echo ok > rapport.txt");
    expect(matched(s)).toHaveLength(3);
  });
});
