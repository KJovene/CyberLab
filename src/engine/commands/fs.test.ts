import { describe, expect, it } from "vitest";
import { makeAccountsSession, makeSession, makeTestWorld } from "../testing/fixtures";

describe("ls", () => {
  it("liste le home", () => {
    expect(makeSession().execute("ls").stdout).toBe("mission.txt\nnotes\n");
  });
  it("-la", () => {
    const out = makeSession().execute("ls -la").stdout;
    expect(out).toContain("drwxr-xr-x");
    expect(out).toContain("-rw-r--r--");
    expect(out).toContain("drwxr-xr-x 2 recrue recrue 4096 Dec  8 13:32 notes");
    expect(out.split("\n")[0]).toMatch(/^total \d+$/);
    expect(out.split("\n")[1]).toMatch(/ \.$/);
  });
  it("-l : ligne total et tailles en octets UTF-8", () => {
    const s = makeSession();
    s.execute("cat mission.txt > accent.txt");
    s.execute("echo é > e.txt");
    const out = s.execute("ls -l").stdout.split("\n");
    expect(out[0]).toBe("total 16");
    expect(out.find((l) => l.endsWith(" e.txt"))).toContain(" recrue    3 Dec  8 13:32 e.txt");
    expect(s.execute("ls -l mission.txt").stdout.startsWith("total")).toBe(false);
    expect(s.execute("ls").stdout.startsWith("total")).toBe(false);
  });
  it("chemin inexistant", () => {
    expect(makeSession().execute("ls /nope")).toMatchObject({
      stderr: "ls: cannot access '/nope': No such file or directory",
      exitCode: 2,
    });
  });
  it("option non simulée", () => {
    expect(makeSession().execute("ls -x")).toMatchObject({
      stderr: "ls: option '-x' non simulée dans CyberLab. Tape « man ls » pour les options disponibles.",
      exitCode: 2,
    });
  });
});

describe("cd / pwd", () => {
  it("erreurs", () => {
    const s = makeSession();
    expect(s.execute("cd nope")).toMatchObject({ stderr: "bash: cd: nope: No such file or directory", exitCode: 1 });
    expect(s.execute("cd mission.txt").stderr).toBe("bash: cd: mission.txt: Not a directory");
  });
  it("cd avec plusieurs arguments", () => {
    const s = makeSession();
    expect(s.execute("cd a b")).toMatchObject({ stderr: "bash: cd: too many arguments", exitCode: 1 });
    expect(s.cwd).toBe("/home/recrue");
  });
  it("sans argument et ..", () => {
    const s = makeSession();
    s.execute("cd /etc");
    s.execute("cd");
    expect(s.cwd).toBe("/home/recrue");
    s.execute("cd /");
    s.execute("cd ..");
    expect(s.cwd).toBe("/");
  });
  it("pwd", () => {
    expect(makeSession().execute("pwd").stdout).toBe("/home/recrue\n");
  });
});

describe("cat", () => {
  it("répertoire et absent", () => {
    const s = makeSession();
    expect(s.execute("cat notes")).toMatchObject({ stderr: "cat: notes: Is a directory", exitCode: 1 });
    expect(s.execute("cat absent").stderr).toBe("cat: absent: No such file or directory");
  });
  it("concatène", () => {
    expect(makeSession().execute("cat mission.txt notes/todo.txt").stdout).toBe("Bienvenuescanner\nvisiter\n");
  });
});

describe("ls : métadonnées, droits, options", () => {
  it("ls -l : taille, date de l'horloge, propriétaire ; /dev/null, lien, bit sticky", () => {
    const s = makeAccountsSession();
    s.currentHost.vfs.symlink("/srv/f", "/srv/lien");
    expect(s.execute("ls -l /srv/f").stdout).toBe("-rw-r--r-- 1 root root 1234 Dec 10 12:00 /srv/f\n");
    expect(s.execute("ls -l /dev/null").stdout).toBe("crw-rw-rw- 1 root root 1, 3 Dec 10 12:00 /dev/null\n");
    expect(s.execute("ls -l /srv/lien").stdout).toBe("lrwxrwxrwx 1 root root 6 Dec 10 12:00 /srv/lien -> /srv/f\n");
    expect(s.execute("ls -ld /tmp").stdout).toBe("drwxrwxrwt 2 root root 4096 Dec 10 12:00 /tmp\n");
    expect(s.execute("ls -l /srv").stdout).toBe(
      [
        "total 12",
        "-rw-r--r-- 1 root  root  1234 Dec 10 12:00 f",
        "lrwxrwxrwx 1 root  root     6 Dec 10 12:00 lien -> /srv/f",
        "drwxr-xr-x 2 root  root  4096 Dec 10 12:00 partage",
        "drwx------ 2 admin admin 4096 Dec 10 12:00 prive",
        "",
      ].join("\n"),
    );
    expect(s.execute("ls -lh /srv/f").stdout).toBe("-rw-r--r-- 1 root root 1.3K Dec 10 12:00 /srv/f\n");
    expect(s.execute("ls /srv/lien").stdout).toBe("/srv/lien\n");
  });

  it("dossier étranger 0700, fichier dedans : messages de ls et de cd", () => {
    const s = makeAccountsSession();
    expect(s.execute("ls /srv/prive")).toMatchObject({ stderr: "ls: cannot open directory '/srv/prive': Permission denied", exitCode: 2 });
    expect(s.execute("ls -l /srv/prive/f")).toMatchObject({ stderr: "ls: cannot access '/srv/prive/f': Permission denied", exitCode: 2 });
    expect(s.execute("cd /srv/prive")).toMatchObject({ stderr: "bash: cd: /srv/prive: Permission denied", exitCode: 1 });
    expect(s.cwd).toBe("/home/recrue");
    // Le dossier personnel d'admin (0750) est fermé aux autres.
    expect(s.execute("ls /home/admin").stderr).toBe("ls: cannot open directory '/home/admin': Permission denied");
    // Lisible mais pas traversable : les noms, et ? pour le détail.
    s.currentHost.vfs.chmod("/srv/prive", 0o704);
    expect(s.execute("ls /srv/prive").stdout).toBe("f\n");
    expect(s.execute("ls -l /srv/prive")).toMatchObject({
      stdout: "total 0\n-????????? ? ? ? ?            ? f\n",
      stderr: "ls: cannot access '/srv/prive/f': Permission denied",
      exitCode: 1,
    });
  });

  it("écriture refusée dans un dossier sans w (redirection), root passe outre", () => {
    const s = makeAccountsSession();
    expect(s.execute("echo x > /srv/nouveau")).toMatchObject({ stderr: "bash: /srv/nouveau: Permission denied", exitCode: 1 });
    expect(s.execute("echo x >> /srv/f")).toMatchObject({ stderr: "bash: /srv/f: Permission denied", exitCode: 1 });
    expect(s.currentHost.vfs.read("/srv/f")).toHaveLength(1234);
    s.execute("sudo -i");
    s.execute("recrue");
    expect(s.execute("cat /srv/partage/secret.txt; echo x > /srv/nouveau; ls /srv/prive").stdout).toBe("motif confidentiel\nf\n");
  });

  it("-a, -A, -d, -R, -t, -S, -r ; fichiers avant dossiers ; -i non simulé", () => {
    const s = makeAccountsSession();
    s.execute("echo plus-gros-que-les-autres > gros.txt");
    s.execute("echo .x > .cache");
    expect(s.execute("ls").stdout).toBe("gros.txt\nmission.txt\nnotes\n");
    expect(s.execute("ls -a").stdout).toBe(".\n..\n.cache\ngros.txt\nmission.txt\nnotes\n");
    expect(s.execute("ls -A").stdout).toBe(".cache\ngros.txt\nmission.txt\nnotes\n");
    expect(s.execute("ls -d notes").stdout).toBe("notes\n");
    expect(s.execute("ls -R").stdout).toBe(".:\ngros.txt\nmission.txt\nnotes\n\n./notes:\ntodo.txt\n");
    expect(s.execute("ls -S").stdout).toBe("notes\ngros.txt\nmission.txt\n");
    expect(s.execute("ls -r").stdout).toBe("notes\nmission.txt\ngros.txt\n");
    expect(s.execute("ls notes mission.txt").stdout).toBe("mission.txt\n\nnotes:\ntodo.txt\n");
    expect(s.execute("ls -i")).toMatchObject({ stderr: "ls: option '-i' non simulée dans CyberLab. Tape « man ls » pour les options disponibles.", exitCode: 2 });
  });

  it("-t : le plus récent d'abord (horloge du monde)", () => {
    let now = new Date("2026-12-10T12:00:00Z");
    const s = makeSession(makeTestWorld(() => now));
    s.execute("echo a > ancien");
    now = new Date("2026-12-10T12:05:00Z");
    s.execute("echo b > recent");
    expect(s.execute("ls -t").stdout).toBe("recent\nancien\nmission.txt\nnotes\n");
    expect(s.execute("ls -l recent").stdout).toContain(" Dec 10 12:05 recent");
  });
});

describe("droits : aucun détour vers un fichier 0600 d'un autre utilisateur", () => {
  it("cat, <, tube, head, tail, base64, grep (fichier et motif), test -r : tout est refusé, aucun contenu ne fuit", () => {
    const s = makeAccountsSession();
    const lines: [string, string][] = [
      ["cat /srv/partage/secret.txt", "cat: /srv/partage/secret.txt: Permission denied"],
      ["cat < /srv/partage/secret.txt", "bash: /srv/partage/secret.txt: Permission denied"],
      ["cat /srv/partage/secret.txt | cat", "cat: /srv/partage/secret.txt: Permission denied"],
      ["head /srv/partage/secret.txt", "head: cannot open '/srv/partage/secret.txt' for reading: Permission denied"],
      ["tail -n 1 /srv/partage/secret.txt", "tail: cannot open '/srv/partage/secret.txt' for reading: Permission denied"],
      ["base64 /srv/partage/secret.txt", "base64: /srv/partage/secret.txt: Permission denied"],
      ["grep motif /srv/partage/secret.txt", "grep: /srv/partage/secret.txt: Permission denied"],
    ];
    for (const [line, stderr] of lines) {
      const r = s.execute(line);
      expect(r.stderr, line).toBe(stderr);
      expect(r.stdout, line).not.toContain("confidentiel");
      expect(r.stdout, line).not.toContain("bW90aWYg"); // « motif » en base64
    }
    const g = s.execute("grep motif /srv/partage/*");
    expect(g.stdout).toBe("/srv/partage/public.txt:motif public\n");
    expect(g.stderr).toBe("grep: /srv/partage/secret.txt: Permission denied");
    expect(s.execute("cat $(echo /srv/partage/secret.txt) 2>&1").stdout).not.toContain("confidentiel");
    expect(s.execute("echo /srv/prive/*").stdout).toBe("/srv/prive/*\n");
    expect(s.execute("[ -r /srv/partage/secret.txt ] || echo illisible").stdout).toBe("illisible\n");
    expect(s.execute("[ -e /srv/prive/f ] || echo invisible").stdout).toBe("invisible\n");
    expect(s.events.all().some((e) => e.type === "file_read" && e.path === "/srv/partage/secret.txt")).toBe(false);
  });

  it("test -r/-w/-x suivent les droits réels", () => {
    const s = makeAccountsSession();
    s.execute("echo x > f; chmod 500 f");
    expect(s.execute("[ -r f ] && [ ! -w f ] && [ -x f ] && echo ok").stdout).toBe("ok\n");
    expect(s.execute("[ -w /etc/passwd ] || echo non").stdout).toBe("non\n");
    expect(s.execute("[ -x /srv/prive ] || echo non").stdout).toBe("non\n");
    expect(s.execute("[ -k /tmp ] && [ -O f ] && echo ok").stdout).toBe("ok\n");
  });
});

describe("ls -R : sous-dossier illisible", () => {
  it("code 1 (2 seulement pour un argument de la ligne de commande)", () => {
    const s = makeAccountsSession();
    const r = s.execute("ls -R /srv");
    expect(r.stderr).toBe("ls: cannot open directory '/srv/prive': Permission denied");
    expect(r.exitCode).toBe(1);
    expect(r.stdout).toContain("/srv/partage:\npublic.txt\nsecret.txt\n");
    expect(s.execute("ls -R /srv/prive").exitCode).toBe(2);
  });
});
