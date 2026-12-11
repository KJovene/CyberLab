import { describe, expect, it } from "vitest";
import { MissionRun } from "@/engine/game/missionRun";
import { getMission } from "@/missions";
import { launchedScript, listScripts, notFound, parseScriptLine, worldScripts, wrongLanguage } from "./scriptCommand";

/** Date de début des parties de test (horloge simulée). */
const AT = { startedAt: new Date("2026-12-08T13:32:00Z") };

function session(cwd = "/home/recrue") {
  const run = new MissionRun(getMission("initiation")!, AT);
  run.session.cwd = cwd;
  return run.session;
}

describe("parseScriptLine : lancer un script", () => {
  it("python, python3 et node avec un chemin de la bibliothèque (relatif ou sous ~/scripts)", () => {
    expect(parseScriptLine("python exemples/bonjour.py", session())).toEqual({
      kind: "run",
      command: "python",
      lang: "python",
      path: "exemples/bonjour.py",
      abs: "/home/recrue/scripts/exemples/bonjour.py",
    });
    expect(parseScriptLine("python3 ~/scripts/a.py", session())).toMatchObject({ command: "python3", lang: "python", path: "a.py" });
    expect(parseScriptLine("node /home/recrue/scripts/exemples/requete_http.js", session())).toMatchObject({
      lang: "js",
      path: "exemples/requete_http.js",
    });
    expect(parseScriptLine("  node   ./exemples/x.js  ", session())).toMatchObject({ path: "exemples/x.js" });
    // Relatif : toujours dans la bibliothèque, quel que soit le dossier courant.
    expect(parseScriptLine("python a.py", session("/tmp"))).toMatchObject({ path: "a.py", abs: "/home/recrue/scripts/a.py" });
  });

  it("chemin hors de la bibliothèque : path null, chemin absolu gardé pour le message", () => {
    expect(parseScriptLine("python /tmp/x.py", session())).toMatchObject({ path: null, abs: "/tmp/x.py" });
    expect(parseScriptLine("python ../x.py", session())).toMatchObject({ path: null, abs: "/home/recrue/x.py" });
    expect(parseScriptLine("python ~/x.py", session())).toMatchObject({ path: null, abs: "/home/recrue/x.py" });
  });

  it("formes laissées au moteur : sans fichier, option, arguments, tube, redirection, autre commande", () => {
    for (const line of [
      "python",
      "node",
      "python -c 'print(1)'",
      "python a.py 10.10.0.10",
      "node a.js | grep 200",
      "python a.py > out.txt",
      "cat a.py",
      "pythonx a.py",
      "python 'a.py",
      "",
    ]) {
      expect(parseScriptLine(line, session()), line).toBeNull();
    }
  });

  it("connecté à une autre machine (ssh) : rien n'est pris en charge, le moteur répond", () => {
    const s = session();
    const target = s.world.hosts.find((h) => h !== s.world.attacker)!;
    s.pushHost({ host: target, user: "admin", home: "/home/recrue", cwd: "/home/recrue", label: target.ip });
    expect(parseScriptLine("python exemples/bonjour.py", s)).toBeNull();
    expect(parseScriptLine("ls ~/scripts", s)).toBeNull();
    expect(s.execute("python exemples/bonjour.py").stderr).toContain("tape « exit » pour y revenir");
  });
});

describe("parseScriptLine : ls ~/scripts", () => {
  it("chemins de la bibliothèque, depuis n'importe quel dossier", () => {
    expect(parseScriptLine("ls ~/scripts", session())).toEqual({ kind: "ls", targets: [{ arg: "~/scripts", dir: "" }] });
    expect(parseScriptLine("ls scripts/exemples/", session())).toEqual({
      kind: "ls",
      targets: [{ arg: "scripts/exemples/", dir: "exemples" }],
    });
    expect(parseScriptLine("ls /home/recrue/scripts", session("/tmp"))).toMatchObject({ targets: [{ dir: "" }] });
    expect(parseScriptLine("ls -l ~/scripts", session())).toEqual({
      kind: "ls",
      option: "-l",
      targets: [{ arg: "~/scripts", dir: "" }],
    });
  });

  it("avec une option, laissé au moteur dès que ~/scripts existe dans la machine (scripts bash copiés)", () => {
    const run = new MissionRun(getMission("initiation")!, AT);
    expect(parseScriptLine("ls -l ~/scripts", run.session)).toMatchObject({ kind: "ls", option: "-l" });
    run.writeFile("verif.sh", "echo ok\n");
    expect(parseScriptLine("ls -l ~/scripts", run.session)).toBeNull();
    expect(parseScriptLine("ls ~/scripts", run.session)).toMatchObject({ kind: "ls" });
  });

  it("ls ailleurs (ou mélangé) : laissé au moteur", () => {
    for (const line of ["ls", "ls ~", "ls scripts", "ls ~/scripts /etc", "ls ~/scripts | grep a", "ls ~/scriptsx"]) {
      // « ls scripts » depuis /tmp vise /tmp/scripts.
      expect(parseScriptLine(line, session(line === "ls scripts" ? "/tmp" : "/home/recrue")), line).toBeNull();
    }
  });
});

describe("listScripts", () => {
  const files = [{ path: "exemples/bonjour.py" }, { path: "exemples/requete_http.js" }, { path: "outils/scan/a.js" }, { path: "main.py" }];

  it("liste un dossier comme ls (un nom par ligne, ordre alphabétique, dossiers compris)", () => {
    expect(listScripts(files, { targets: [{ arg: "~/scripts", dir: "" }] })).toEqual({
      stdout: "exemples\nmain.py\noutils\n",
      stderr: "",
      exitCode: 0,
    });
    expect(listScripts(files, { targets: [{ arg: "~/scripts/exemples", dir: "exemples" }] }).stdout).toBe(
      "bonjour.py\nrequete_http.js\n",
    );
    expect(listScripts([], { targets: [{ arg: "~/scripts", dir: "" }] })).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  });

  it("fichier, absent, plusieurs chemins, option", () => {
    expect(listScripts(files, { targets: [{ arg: "~/scripts/main.py", dir: "main.py" }] }).stdout).toBe("~/scripts/main.py\n");
    expect(listScripts(files, { targets: [{ arg: "~/scripts/x", dir: "x" }] })).toEqual({
      stdout: "",
      stderr: "ls: cannot access '~/scripts/x': No such file or directory",
      exitCode: 2,
    });
    expect(
      listScripts(files, {
        targets: [
          { arg: "~/scripts/exemples", dir: "exemples" },
          { arg: "~/scripts/outils", dir: "outils" },
        ],
      }).stdout,
    ).toBe("~/scripts/exemples:\nbonjour.py\nrequete_http.js\n\n~/scripts/outils:\nscan\n");
    expect(listScripts(files, { option: "-l", targets: [{ arg: "~/scripts", dir: "" }] })).toMatchObject({
      stdout: "",
      exitCode: 2,
      stderr: expect.stringContaining("ls: option '-l' non simulée"),
    });
  });
});

describe("ls ~/scripts : union de la machine (scripts bash) et de la bibliothèque Python/JS", () => {
  it("worldScripts liste ~/scripts de la machine (dossiers compris), vide s'il n'existe pas", () => {
    const run = new MissionRun(getMission("initiation")!, AT);
    const vfs = run.session.world.attacker.vfs;
    const { cred, home } = run.session.login;
    expect(worldScripts(vfs, `${home}/scripts`, cred)).toEqual([]);
    run.writeFile("verif.sh", "echo ok\n");
    run.writeFile("outils/scan.sh", "echo scan\n");
    run.execute("mkdir scripts/vide");
    expect(worldScripts(vfs, `${home}/scripts`, cred)).toEqual([
      { path: "outils", dir: true },
      { path: "outils/scan.sh", dir: false },
      { path: "verif.sh", dir: false },
      { path: "vide", dir: true },
    ]);
  });

  it("listScripts fusionne les deux (dossier vide, fichier, dossier commun)", () => {
    const entries = [
      { path: "exemples/bonjour.py" },
      { path: "outils/a.js" },
      { path: "outils", dir: true },
      { path: "outils/scan.sh", dir: false },
      { path: "verif.sh", dir: false },
      { path: "vide", dir: true },
    ];
    expect(listScripts(entries, { targets: [{ arg: "~/scripts", dir: "" }] }).stdout).toBe("exemples\noutils\nverif.sh\nvide\n");
    expect(listScripts(entries, { targets: [{ arg: "~/scripts/outils", dir: "outils" }] }).stdout).toBe("a.js\nscan.sh\n");
    expect(listScripts(entries, { targets: [{ arg: "~/scripts/vide", dir: "vide" }] })).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(listScripts(entries, { targets: [{ arg: "scripts/verif.sh", dir: "verif.sh" }] }).stdout).toBe("scripts/verif.sh\n");
  });
});

describe("launchedScript : script bash de ~/scripts absent de la machine, lancé au terminal", () => {
  it("bash, sh, source, ., ./ ; chemin relatif au dossier courant ; rien si présent, hors ~/scripts ou autre forme", () => {
    const run = new MissionRun(getMission("initiation")!, AT);
    const s = run.session;
    expect(launchedScript("bash scripts/verif.sh", s)).toBe("verif.sh");
    expect(launchedScript("sh ~/scripts/a/b.sh x", s)).toBe("a/b.sh");
    expect(launchedScript("source scripts/v.sh", s)).toBe("v.sh");
    expect(launchedScript(". /home/recrue/scripts/v.sh", s)).toBe("v.sh");
    expect(launchedScript("./scripts/v.sh 10.10.0.10", s)).toBe("v.sh");
    for (const line of ["bash v.sh", "bash scripts/v.py", "cat scripts/v.sh", "bash -c x", "bash scripts/v.sh | cat", "bash scripts/!x.sh", "bash"]) {
      expect(launchedScript(line, s), line).toBeNull();
    }
    run.writeFile("verif.sh", "echo\n");
    expect(launchedScript("bash scripts/verif.sh", s)).toBeNull();
    s.cwd = "/home/recrue/scripts";
    expect(launchedScript("bash autre.sh", s)).toBe("autre.sh");
  });
});

describe("messages d'erreur réalistes", () => {
  it("fichier introuvable : python (code 2), node (code 1)", () => {
    expect(notFound("python", "/home/recrue/scripts/x.py")).toEqual({
      stderr: "python: can't open file '/home/recrue/scripts/x.py': [Errno 2] No such file or directory",
      exitCode: 2,
    });
    expect(notFound("python3", "/tmp/x.py").stderr).toBe("python3: can't open file '/tmp/x.py': [Errno 2] No such file or directory");
    const node = notFound("node", "/home/recrue/scripts/x.js");
    expect(node.exitCode).toBe(1);
    expect(node.stderr).toContain("Error: Cannot find module '/home/recrue/scripts/x.js'");
    expect(node.stderr).toContain("code: 'MODULE_NOT_FOUND'");
  });

  it("mauvais langage : indique la bonne commande", () => {
    expect(wrongLanguage("python", "a.js").stderr).toContain("node a.js");
    expect(wrongLanguage("node", "a.py").stderr).toContain("python a.py");
    expect(wrongLanguage("node", "a.py").exitCode).toBe(2);
    expect(wrongLanguage("python", "outils/verif.sh").stderr).toBe(
      "(CyberLab) python exécute les fichiers .py : pour un script bash, tape « bash ~/scripts/outils/verif.sh ».",
    );
  });
});
