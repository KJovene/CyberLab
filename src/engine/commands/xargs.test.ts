import { describe, expect, it } from "vitest";
import { expectQuick } from "../testing/timing";
import { ReplayBudgetError } from "../shell/budget";
import type { ShellSession } from "../shell/session";
import { makeAccountsSession, makeSession } from "../testing/fixtures";

const out = (s: ShellSession, line: string) => s.execute(line).stdout;

/** Exécute une ligne ; sa durée n'est bornée que dans le projet perf (`expectQuick`) : ici, ses bornes et sa sortie. */
function fast(s: ShellSession, line: string, ms = 1000) {
  const t = performance.now();
  const r = s.execute(line);
  expectQuick(performance.now() - t, ms, line.slice(0, 80));
  return r;
}

describe("xargs : exemples du brief", () => {
  it("find . -name '*.tmp' | xargs rm", () => {
    const s = makeSession();
    s.execute("mkdir -p d/sous; touch d/a.tmp d/sous/b.tmp d/garde.txt");
    expect(s.execute("find . -name '*.tmp' | xargs rm")).toMatchObject({ stdout: "", stderr: "", exitCode: 0 });
    expect(out(s, "find d -type f")).toBe("d/garde.txt\n");
    expect(s.events.all()).toContainEqual({ type: "file_deleted", host: "10.10.0.2", path: "/home/recrue/d/a.tmp" });
    expect(s.events.all()).toContainEqual({ type: "command_run", name: "rm" });
  });

  it("cat hosts | xargs -I {} ping -c1 {}", () => {
    const s = makeSession();
    s.execute("printf '10.10.0.10\\n10.10.0.99\\n' > hosts");
    const r = s.execute("cat hosts | xargs -I {} ping -c1 {}");
    expect(r.stdout).toContain("PING 10.10.0.10 (10.10.0.10) 56(84) bytes of data.\n64 bytes from 10.10.0.10");
    expect(r.stdout).toContain("--- 10.10.0.99 ping statistics ---\n1 packets transmitted, 0 received, 100% packet loss");
    // Une des commandes a échoué (hôte injoignable) : code 123, comme GNU.
    expect(r.exitCode).toBe(123);
  });
});

describe("xargs : éléments, lots, options", () => {
  const s = makeSession();
  it("sans commande : echo ; -n ; lots de MAX_FILE_ARGS au plus", () => {
    expect(out(s, "printf 'a b\\nc\\n' | xargs")).toBe("a b c\n");
    expect(out(s, "echo a b c d e | xargs -n 2 echo X")).toBe("X a b\nX c d\nX e\n");
    expect(out(s, "echo a b c | xargs -n1")).toBe("a\nb\nc\n");
    expect(out(s, "seq 1 70 | xargs echo | wc -l")).toBe("2\n");
    expect(out(s, "seq 1 70 | xargs echo | head -1 | wc -w")).toBe("64\n");
  });

  it("guillemets, \\, -d, -I avec plusieurs {}", () => {
    expect(out(s, "echo '\"a b\" c' | xargs -n1")).toBe("a b\nc\n");
    expect(out(s, "echo \"'x y' z\\\\ w\" | xargs -n1")).toBe("x y\nz w\n");
    expect(s.execute("echo \"it's\" | xargs echo")).toMatchObject({
      stderr: "xargs: unmatched single quote; by default quotes are special to xargs unless you use the -0 option",
      exitCode: 1,
    });
    expect(out(s, "printf 'a b\\nc\\n' | xargs -d '\\n' -n1 echo")).toBe("a b\nc\n");
    expect(out(s, "printf 'a,b,c' | xargs -d , -n1")).toBe("a\nb\nc\n");
    expect(out(s, "printf '  x y\\n\\nz\\n' | xargs -I {} echo [{}] {}")).toBe("[x y] x y\n[z] z\n");
    expect(out(s, "printf 'a\\nb\\n' | xargs -I@ echo @-@")).toBe("a-a\nb-b\n");
  });

  it("-r : rien si l'entrée est vide ; sinon la commande est lancée une fois", () => {
    expect(s.execute("echo | xargs -r echo rien")).toMatchObject({ stdout: "", exitCode: 0 });
    expect(out(s, "echo | xargs echo vide")).toBe("vide\n");
    expect(out(s, "printf '' | xargs -I {} echo {}")).toBe("");
  });

  it("codes de GNU : 123 (échec d'une commande), 127 (introuvable), 124 (255)", () => {
    expect(s.execute("echo x | xargs false")).toMatchObject({ exitCode: 123 });
    expect(s.execute("echo x | xargs nosuch")).toMatchObject({ stderr: "xargs: nosuch: No such file or directory", exitCode: 127 });
    expect(s.execute("echo x | xargs cd")).toMatchObject({ stderr: "xargs: cd: No such file or directory", exitCode: 127 });
    expect(s.execute("echo x | xargs cat")).toMatchObject({ stderr: "cat: x: No such file or directory", exitCode: 123 });
  });

  it("options non simulées et erreurs d'options", () => {
    expect(s.execute("echo x | xargs -0 echo")).toMatchObject({ stderr: expect.stringContaining("xargs: (CyberLab) l'option -0 n'est pas simulée"), exitCode: 1 });
    expect(s.execute("echo x | xargs -P 2 echo").stderr).toBe("xargs: option '-P' non simulée dans CyberLab. Tape « man xargs » pour les options disponibles.");
    expect(s.execute("echo a | xargs -n 0").stderr).toBe("xargs: value 0 for -n option should be >= 1\nTry 'xargs --help' for more information.");
    expect(s.execute("echo a | xargs -n x").stderr).toBe('xargs: invalid number "x" for -n option\nTry \'xargs --help\' for more information.');
    expect(s.execute("echo a | xargs -d ab").stderr).toContain("xargs: Invalid input delimiter specification ab");
  });
});

describe("xargs : droits, commandes interactives, imbrication", () => {
  it("les commandes s'exécutent avec l'identité du shell", () => {
    const a = makeAccountsSession();
    const r = a.execute("echo /srv/partage/secret.txt /srv/partage/public.txt | xargs cat");
    expect(r).toMatchObject({ stdout: "motif public\n", stderr: "cat: /srv/partage/secret.txt: Permission denied", exitCode: 123 });
    expect(a.execute("echo /srv/f | xargs rm").stderr).toBe("rm: cannot remove '/srv/f': Permission denied");
  });

  it("commandes interactives refusées (comme find -exec) ; sudo -i refusé même sans mot de passe (P7-R19)", () => {
    const s = makeSession();
    const r = s.execute("echo 10.10.0.10 | xargs ssh");
    expect(r.stderr).toContain("(CyberLab) tape « ssh » seule sur sa ligne");
    expect(s.execute("echo admin | xargs su").stderr).toContain("(CyberLab) tape « su » seule sur sa ligne");
    expect(s.execute("echo id | xargs sudo").stderr).toContain("(CyberLab) tape « sudo » seule sur sa ligne");
    expect(s.inMode()).toBe(false);
    const n = makeAccountsSession("recrue ALL=(ALL) NOPASSWD: ALL\n");
    expect(n.execute("echo | xargs -r sudo -i").exitCode).toBe(0);
    expect(n.execute("printf '' | xargs sudo -i")).toMatchObject({ stderr: expect.stringContaining("(CyberLab) tape « sudo » seule sur sa ligne"), exitCode: 123 });
    expect(out(n, "whoami")).toBe("recrue\n");
    expect(n.prompt()).toBe("recrue@kali:~$ ");
    expect(out(n, "echo id | xargs sudo")).toBe("uid=0(root) gid=0(root) groups=0(root)\n");
  });

  it("xargs et find -exec imbriqués : bornés", () => {
    const s = makeSession();
    const r = fast(s, `echo x | xargs ${"xargs ".repeat(20)}echo`);
    expect(r.stderr).toBe("xargs: (CyberLab) commandes imbriquées (find -exec, xargs) limitées à 8 niveaux");
    s.execute("touch f");
    const f = fast(s, `find f -exec xargs ${"xargs ".repeat(10)}echo \\;`);
    expect(f.stderr).toContain("commandes imbriquées");
    expect(fast(s, "echo f | xargs find").stdout).toBe("f\n");
  });
});

describe("xargs : coûts bornés", () => {
  it("-n1 sur une énorme entrée : arrêté par le travail de la ligne, vite", () => {
    const s = makeSession();
    const r = fast(s, "seq 1 300000 | xargs -n1 true");
    expect(r).toMatchObject({ stderr: "xargs: (CyberLab) arrêt : plus de 100000 fichiers parcourus ou commandes lancées sur cette ligne.", exitCode: 1 });
  });

  it("-I {} avec beaucoup de remplacements : lignes bornées et comptées", () => {
    const s = makeSession();
    s.execute(`R=${"{}".repeat(5000)}`);
    const r = fast(s, 'seq 1 100000 | xargs -I {} true "$R"');
    expect(r.stderr).toBe("xargs: (CyberLab) arrêt : plus de 100000 fichiers parcourus ou commandes lancées sur cette ligne.");
    // Sortie pleine : xargs s'arrête (le shell tronque à 1 Mio).
    expect(Number(fast(s, 'seq 1 100000 | xargs -I {} echo "$R" | wc -c').stdout)).toBeLessThanOrEqual(1024 * 1024 + 100);
    const long = fast(s, `printf '%0100d\\n' 0 | xargs -I {} echo "$R"`);
    expect(long).toMatchObject({ stdout: "", stderr: "xargs: argument line too long", exitCode: 1 });
    const huge = fast(s, "printf '%0200000d\\n' 0 | xargs echo");
    expect(huge.stderr).toBe("xargs: argument line too long");
  });

  it("guillemets en masse sans fin de ligne : temps linéaire", () => {
    const s = makeSession();
    const r = fast(s, "printf \"%0300000d\" 0 | sed \"s/0/'a' /g\" | xargs -n 5000 true");
    expect(r.exitCode).toBe(0);
  });

  it("une boucle de xargs dépense le travail de la ligne", () => {
    const s = makeSession();
    const r = fast(s, "for i in $(seq 1 1000); do seq 1 200 | xargs -n1 true; done", 3000);
    expect(r.stderr).toContain("(CyberLab) arrêt");
  });

  it("shouldStop interrompt xargs (rejeu)", () => {
    let stop = false;
    const s = makeSession(undefined, { shouldStop: () => stop });
    s.execute("seq 1 1000 > l");
    stop = true;
    expect(() => s.execute("xargs -n1 echo < l")).toThrow(ReplayBudgetError);
  });
});
