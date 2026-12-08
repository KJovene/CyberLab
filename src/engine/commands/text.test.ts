import { describe, expect, it } from "vitest";
import { makeSession } from "../testing/fixtures";
import type { Command } from "./types";

const nmapStub: Command = {
  name: "nmap",
  summary: "Scanner de ports.",
  manual: "MANUEL NMAP",
  run: () => ({ stdout: "", exitCode: 0 }),
};

function run(line: string) {
  return makeSession().execute(line);
}

describe("echo", () => {
  it("affiche", () => expect(run("echo a b").stdout).toBe("a b\n"));
  it("-n", () => expect(run("echo -n a").stdout).toBe("a"));
  it("-e non simulée", () =>
    expect(run("echo -e x")).toMatchObject({
      stderr: "echo: option '-e' non simulée dans CyberLab. Tape « man echo » pour les options disponibles.",
      exitCode: 2,
    }));
  it("-ne non simulée", () => expect(run("echo -ne x")).toMatchObject({ exitCode: 2 }));
});

describe("grep", () => {
  it("pipe", () => expect(run("cat notes/todo.txt | grep vis").stdout).toBe("visiter\n"));
  it("-i", () => expect(run("grep -i SCAN notes/todo.txt").stdout).toBe("scanner\n"));
  it("aucun résultat", () => expect(run("grep zzz notes/todo.txt").exitCode).toBe(1));
  it("-v", () => expect(run("grep -v scanner notes/todo.txt").stdout).toBe("visiter\n"));
  it("-n", () => expect(run("grep -n vis notes/todo.txt").stdout).toBe("2:visiter\n"));
  it("plusieurs fichiers", () =>
    expect(run("grep Bien mission.txt notes/todo.txt").stdout).toBe("mission.txt:Bienvenue\n"));
  it("regex invalide : repli sous-chaîne", () => expect(run("grep -n '(' notes/todo.txt").exitCode).toBe(1));
  it("option non simulée", () => expect(run("grep -z a b").exitCode).toBe(2));
});

describe("head / tail", () => {
  it("head -n 1", () => expect(run("head -n 1 notes/todo.txt").stdout).toBe("scanner\n"));
  it("head -1", () => expect(run("head -1 notes/todo.txt").stdout).toBe("scanner\n"));
  it("tail -n 1", () => expect(run("tail -n 1 notes/todo.txt").stdout).toBe("visiter\n"));
  it("défaut 10 lignes, stdin", () =>
    expect(run("cat notes/todo.txt | tail").stdout).toBe("scanner\nvisiter\n"));
  it("fichier absent", () => expect(run("head nope").exitCode).toBe(1));
});

describe("base64", () => {
  it("encode", () => expect(run("echo -n bonjour | base64").stdout).toBe("Ym9uam91cg==\n"));
  it("décode", () => expect(run("echo Ym9uam91cg== | base64 -d").stdout).toBe("bonjour"));
  it("accents UTF-8", () => {
    const s = makeSession();
    const enc = s.execute("echo -n été | base64").stdout;
    expect(s.execute(`echo ${enc.trim()} | base64 -d`).stdout).toBe("été");
  });
});

describe("identité, clear, history", () => {
  it("whoami", () => expect(run("whoami").stdout).toBe("recrue\n"));
  it("id", () => expect(run("id").stdout).toBe("uid=1000(recrue) gid=1000(recrue) groups=1000(recrue)\n"));
  it("clear", () => expect(run("clear").clear).toBe(true));
  it("history", () => {
    const s = makeSession();
    s.execute("echo a b");
    expect(s.execute("history").stdout).toBe("    1  echo a b\n    2  history\n");
  });
});

describe("help / man", () => {
  it("help liste chaque commande avec son summary", () => {
    const s = makeSession();
    const out = s.execute("help").stdout;
    for (const n of s.registry.names()) {
      expect(out).toContain(s.registry.get(n)!.summary);
    }
    const width = Math.max(...s.registry.names().map((n) => n.length));
    expect(out).toContain(`  ${"cat".padEnd(width)}  Affiche le contenu de fichiers.`);
  });
  it("man affiche le manuel", () => {
    const s = makeSession();
    s.registry.register(nmapStub);
    expect(s.execute("man nmap").stdout).toBe("MANUEL NMAP\n");
  });
  it("man inconnu", () => {
    expect(run("man inconnu")).toMatchObject({ stderr: "No manual entry for inconnu", exitCode: 16 });
  });
  it("chaque commande a un vrai manuel", () => {
    const s = makeSession();
    for (const n of s.registry.names()) expect(s.registry.get(n)!.manual.length).toBeGreaterThan(40);
  });
});
