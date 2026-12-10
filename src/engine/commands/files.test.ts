import { describe, expect, it } from "vitest";
import type { GameEvent } from "../events/eventLog";
import type { ShellSession } from "../shell/session";
import { makeAccountsSession, makeSession, makeSshWorld } from "../testing/fixtures";
import { credFor } from "../world/users";

const session = makeAccountsSession;
const out = (s: ShellSession, line: string) => s.execute(line).stdout;
const kali = (s: ShellSession) => s.world.attacker;
const fileEvents = (s: ShellSession) =>
  s.events.all().filter((e): e is Extract<GameEvent, { type: "file_created" | "file_modified" | "file_deleted" }> =>
    e.type === "file_created" || e.type === "file_modified" || e.type === "file_deleted",
  );
const H = "/home/recrue";
const ev = (type: string, path: string) => ({ type, host: "10.10.0.2", path });

/** Fichier d'admin posé directement dans le monde. */
function adminFile(s: ShellSession, path: string, content = "x", mode = 0o644) {
  const admin = credFor(kali(s), "admin")!;
  kali(s).vfs.write(path, content, { cred: admin, mode });
}

describe("mkdir", () => {
  it("crée un dossier (umask), -p, -m ; erreurs de GNU ; file_created", () => {
    const s = session();
    expect(s.execute("mkdir a")).toMatchObject({ stdout: "", exitCode: 0 });
    expect(out(s, "stat -c '%a %U' a")).toBe("755 recrue\n");
    expect(s.execute("mkdir a")).toMatchObject({ stderr: "mkdir: cannot create directory 'a': File exists", exitCode: 1 });
    expect(s.execute("mkdir x/y")).toMatchObject({ stderr: "mkdir: cannot create directory 'x/y': No such file or directory", exitCode: 1 });
    expect(s.execute("mkdir -p x/y/z a").exitCode).toBe(0);
    expect(out(s, "stat -c %F x/y/z")).toBe("directory\n");
    expect(s.execute("mkdir -m 700 p").exitCode).toBe(0);
    expect(out(s, "stat -c %a p")).toBe("700\n");
    expect(s.execute("mkdir -m u=rwx,go= q").exitCode).toBe(0);
    expect(out(s, "stat -c %a q")).toBe("700\n");
    s.execute("umask 077; mkdir r");
    expect(out(s, "stat -c %a r")).toBe("700\n");
    expect(s.execute("mkdir /etc/x")).toMatchObject({ stderr: "mkdir: cannot create directory '/etc/x': Permission denied", exitCode: 1 });
    expect(s.execute("mkdir -p mission.txt/x")).toMatchObject({ stderr: "mkdir: cannot create directory 'mission.txt': Not a directory", exitCode: 1 });
    expect(s.execute("mkdir -p mission.txt")).toMatchObject({ stderr: "mkdir: cannot create directory 'mission.txt': File exists", exitCode: 1 });
    expect(s.execute("mkdir")).toMatchObject({ stderr: "mkdir: missing operand\nTry 'mkdir --help' for more information.", exitCode: 1 });
    expect(s.execute("mkdir -m zz d")).toMatchObject({ stderr: "mkdir: invalid mode 'zz'", exitCode: 1 });
    expect(s.execute("mkdir -v d").stderr).toContain("non simulée");
    expect(fileEvents(s)).toContainEqual(ev("file_created", `${H}/x/y/z`));
    expect(fileEvents(s)).toContainEqual(ev("file_created", `${H}/x`));
  });
});

describe("touch", () => {
  it("crée un fichier vide (0666 moins l'umask) ou met sa date à jour ; événements", () => {
    let now = new Date("2026-12-10T12:00:00Z");
    const s = session(undefined, () => now);
    s.execute("touch n");
    expect(out(s, "ls -l n")).toBe("-rw-r--r-- 1 recrue recrue 0 Dec 10 12:00 n\n");
    now = new Date("2026-12-10T15:30:00Z");
    s.execute("touch n mission.txt");
    expect(out(s, "ls -l n")).toBe("-rw-r--r-- 1 recrue recrue 0 Dec 10 15:30 n\n");
    expect(fileEvents(s)).toEqual([ev("file_created", `${H}/n`), ev("file_modified", `${H}/n`), ev("file_modified", `${H}/mission.txt`)]);
  });

  it("dossier sans droit d'écriture : cannot touch … Permission denied ; fichier d'un autre", () => {
    const s = session();
    s.execute("mkdir d; chmod 555 d");
    expect(s.execute("touch d/f")).toMatchObject({ stderr: "touch: cannot touch 'd/f': Permission denied", exitCode: 1 });
    expect(s.execute("touch /srv/partage/secret.txt")).toMatchObject({ stderr: "touch: cannot touch '/srv/partage/secret.txt': Permission denied", exitCode: 1 });
    expect(s.execute("touch absent/f")).toMatchObject({ stderr: "touch: cannot touch 'absent/f': No such file or directory", exitCode: 1 });
    expect(s.execute("touch")).toMatchObject({ stderr: "touch: missing file operand\nTry 'touch --help' for more information.", exitCode: 1 });
    expect(fileEvents(s)).toEqual([ev("file_created", `${H}/d`)]);
  });
});

describe("rm", () => {
  it("fichiers, -r, -f ; erreurs exactes ; file_deleted pour chaque nœud", () => {
    const s = session();
    s.execute("mkdir -p d/e; echo 1 > d/e/f; echo 2 > g");
    expect(s.execute("rm d")).toMatchObject({ stderr: "rm: cannot remove 'd': Is a directory", exitCode: 1 });
    expect(s.execute("rm absent")).toMatchObject({ stderr: "rm: cannot remove 'absent': No such file or directory", exitCode: 1 });
    expect(s.execute("rm -f absent")).toMatchObject({ stderr: "", exitCode: 0 });
    expect(s.execute("rm")).toMatchObject({ stderr: "rm: missing operand\nTry 'rm --help' for more information.", exitCode: 1 });
    expect(s.execute("rm -i g").stderr).toBe("rm: option '-i' non simulée dans CyberLab. Tape « man rm » pour les options disponibles.");
    const before = fileEvents(s).length;
    expect(s.execute("rm g").exitCode).toBe(0);
    expect(s.execute("rm -r d").exitCode).toBe(0);
    expect(out(s, "ls")).toBe("mission.txt\nnotes\n");
    expect(fileEvents(s).slice(before)).toEqual([
      ev("file_deleted", `${H}/g`),
      ev("file_deleted", `${H}/d/e/f`),
      ev("file_deleted", `${H}/d/e`),
      ev("file_deleted", `${H}/d`),
    ]);
  });

  it("rm -r : nlink du parent et place occupée de la machine rétablis", () => {
    const s = session();
    const vfs = kali(s).vfs;
    const used = vfs.usage();
    const nlink = out(s, "stat -c %h .");
    s.execute("mkdir -p d/a/b; echo 12345 > d/a/b/f; echo 1 > d/g");
    expect(vfs.usage()).toBe(used + 8);
    expect(out(s, "stat -c %h .")).toBe(`${Number(nlink) + 1}\n`);
    s.execute("rm -rf d");
    expect(vfs.usage()).toBe(used);
    expect(out(s, "stat -c %h .")).toBe(nlink);
  });

  it("/tmp sticky : on ne supprime pas le fichier d'un autre ; le propriétaire et root le peuvent", () => {
    const s = session();
    adminFile(s, "/tmp/x");
    adminFile(s, "/tmp/y");
    expect(s.execute("rm -f /tmp/x")).toMatchObject({ stderr: "rm: cannot remove '/tmp/x': Operation not permitted", exitCode: 1 });
    expect(kali(s).vfs.stat("/tmp/x")).not.toBeNull();
    s.execute("echo a > /tmp/mien");
    expect(s.execute("rm /tmp/mien").exitCode).toBe(0);
    s.execute("sudo rm /tmp/x");
    expect(s.execute("recrue").exitCode).toBe(0);
    expect(kali(s).vfs.stat("/tmp/x")).toBeNull();
    s.execute("su admin");
    s.execute("Adm1n-pw");
    expect(s.execute("rm /tmp/y").exitCode).toBe(0);
  });

  it("refus de GNU : /, . et .. ; fichier protégé en écriture (confirmation non simulée), -f passe", () => {
    const s = session();
    expect(s.execute("rm -rf /")).toMatchObject({
      stderr: "rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe",
      exitCode: 1,
    });
    expect(s.execute("rm -r .")).toMatchObject({ stderr: "rm: refusing to remove '.' or '..' directory: skipping '.'", exitCode: 1 });
    s.execute("echo a > p; chmod 444 p");
    const r = s.execute("rm p");
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain("(CyberLab)");
    expect(r.stderr).toContain("rm -f");
    expect(s.execute("rm -f p").exitCode).toBe(0);
    expect(s.execute("rm /srv/f")).toMatchObject({ exitCode: 1 });
    expect(s.execute("rm -f /srv/f")).toMatchObject({ stderr: "rm: cannot remove '/srv/f': Permission denied", exitCode: 1 });
  });
});

describe("rmdir", () => {
  it("dossier vide ; erreurs de GNU ; nlink du parent décrémenté ; -p", () => {
    const s = session();
    s.execute("mkdir -p a/b/c v; echo x > a/f");
    const nlink = Number(out(s, "stat -c %h ."));
    expect(s.execute("rmdir a")).toMatchObject({ stderr: "rmdir: failed to remove 'a': Directory not empty", exitCode: 1 });
    expect(s.execute("rmdir mission.txt")).toMatchObject({ stderr: "rmdir: failed to remove 'mission.txt': Not a directory", exitCode: 1 });
    expect(s.execute("rmdir absent")).toMatchObject({ stderr: "rmdir: failed to remove 'absent': No such file or directory", exitCode: 1 });
    expect(s.execute("rmdir .")).toMatchObject({ stderr: "rmdir: failed to remove '.': Invalid argument", exitCode: 1 });
    expect(s.execute("rmdir /srv/prive")).toMatchObject({ stderr: "rmdir: failed to remove '/srv/prive': Permission denied", exitCode: 1 });
    expect(s.execute("rmdir")).toMatchObject({ stderr: "rmdir: missing operand\nTry 'rmdir --help' for more information.", exitCode: 1 });
    expect(s.execute("rmdir v").exitCode).toBe(0);
    expect(out(s, "stat -c %h .")).toBe(`${nlink - 1}\n`);
    expect(out(s, "stat -c %h a/b")).toBe("3\n");
    s.execute("rm a/f");
    expect(s.execute("rmdir -p a/b/c").exitCode).toBe(0);
    expect(out(s, "ls")).toBe("mission.txt\nnotes\n");
    expect(fileEvents(s).filter((e) => e.type === "file_deleted").map((e) => e.path)).toEqual([`${H}/v`, `${H}/a/f`, `${H}/a/b/c`, `${H}/a/b`, `${H}/a`]);
  });
});

describe("cp", () => {
  it("fichier, vers un dossier, -r ; erreurs de GNU ; file_created", () => {
    const s = session();
    expect(s.execute("cp mission.txt copie").exitCode).toBe(0);
    expect(out(s, "cat copie")).toBe("Bienvenue");
    expect(s.execute("cp notes d")).toMatchObject({ stderr: "cp: -r not specified; omitting directory 'notes'", exitCode: 1 });
    expect(s.execute("cp -r notes d").exitCode).toBe(0);
    expect(out(s, "cat d/todo.txt")).toBe("scanner\nvisiter\n");
    expect(s.execute("cp -r notes d").exitCode).toBe(0);
    expect(out(s, "ls d")).toBe("notes\ntodo.txt\n");
    s.execute("cp mission.txt copie d");
    expect(out(s, "ls d")).toBe("copie\nmission.txt\nnotes\ntodo.txt\n");
    expect(s.execute("cp mission.txt copie absent")).toMatchObject({ stderr: "cp: target 'absent' is not a directory", exitCode: 1 });
    expect(s.execute("cp absent x")).toMatchObject({ stderr: "cp: cannot stat 'absent': No such file or directory", exitCode: 1 });
    expect(s.execute("cp mission.txt mission.txt")).toMatchObject({ stderr: "cp: 'mission.txt' and 'mission.txt' are the same file", exitCode: 1 });
    expect(s.execute("cp mission.txt /etc/x")).toMatchObject({ stderr: "cp: cannot create regular file '/etc/x': Permission denied", exitCode: 1 });
    expect(s.execute("cp")).toMatchObject({ stderr: "cp: missing file operand\nTry 'cp --help' for more information.", exitCode: 1 });
    expect(s.execute("cp a")).toMatchObject({ stderr: "cp: missing destination file operand after 'a'\nTry 'cp --help' for more information.", exitCode: 1 });
    expect(s.execute("cp -r notes mission.txt")).toMatchObject({ stderr: "cp: cannot overwrite non-directory 'mission.txt' with directory 'notes'", exitCode: 1 });
    expect(fileEvents(s)).toContainEqual(ev("file_created", `${H}/copie`));
    expect(fileEvents(s)).toContainEqual(ev("file_created", `${H}/d/todo.txt`));
    expect(fileEvents(s)).toContainEqual(ev("file_created", `${H}/d/notes/todo.txt`));
  });

  it("fichier 0600 d'un autre : cannot open … for reading, rien n'est créé", () => {
    const s = session();
    expect(s.execute("cp /srv/partage/secret.txt /tmp/x")).toMatchObject({
      stderr: "cp: cannot open '/srv/partage/secret.txt' for reading: Permission denied",
      exitCode: 1,
    });
    expect(kali(s).vfs.lstat("/tmp/x")).toBeNull();
    expect(fileEvents(s)).toEqual([]);
    expect(s.execute("cp -r /srv/prive /tmp/p")).toMatchObject({ stderr: "cp: cannot access '/srv/prive': Permission denied", exitCode: 1 });
  });

  it("un dossier dans lui-même est refusé ; -p garde droits et date ; sans -p, umask appliqué", () => {
    let now = new Date("2026-12-10T12:00:00Z");
    const s = session(undefined, () => now);
    s.execute("mkdir -p a/b");
    expect(s.execute("cp -r a a/b")).toMatchObject({ stderr: "cp: cannot copy a directory, 'a', into itself, 'a/b/a'", exitCode: 1 });
    expect(out(s, "ls a/b")).toBe("");
    s.execute("echo x > f; chmod 750 f");
    now = new Date("2026-12-10T18:00:00Z");
    s.execute("umask 077; cp f g; cp -p f h");
    expect(out(s, "stat -c '%a %y' f g h")).toBe(
      "750 2026-12-10 12:00:00.000000000 +0000\n700 2026-12-10 18:00:00.000000000 +0000\n750 2026-12-10 12:00:00.000000000 +0000\n",
    );
  });

  it("-r copie un lien comme un lien ; sans -r, le contenu pointé", () => {
    const s = session();
    s.execute("mkdir d; ln -s ../mission.txt d/lien; cp d/lien c1; cp -r d e");
    expect(out(s, "stat -c %F c1 e/lien")).toBe("regular file\nsymbolic link\n");
  });
});

describe("mv", () => {
  it("renomme, déplace dans un dossier ; erreurs de GNU ; événements", () => {
    const s = session();
    s.execute("echo a > f; mkdir d");
    expect(s.execute("mv f g").exitCode).toBe(0);
    expect(s.execute("mv g d").exitCode).toBe(0);
    expect(out(s, "cat d/g")).toBe("a\n");
    expect(s.execute("mv mission.txt mission.txt")).toMatchObject({ stderr: "mv: 'mission.txt' and 'mission.txt' are the same file", exitCode: 1 });
    expect(s.execute("mv absent x")).toMatchObject({ stderr: "mv: cannot stat 'absent': No such file or directory", exitCode: 1 });
    expect(s.execute("mv mission.txt /etc/x")).toMatchObject({ stderr: "mv: cannot move 'mission.txt' to '/etc/x': Permission denied", exitCode: 1 });
    expect(s.execute("mv mission.txt d/g absent")).toMatchObject({ stderr: "mv: target 'absent' is not a directory", exitCode: 1 });
    expect(s.execute("mv d mission.txt")).toMatchObject({ stderr: "mv: cannot overwrite non-directory 'mission.txt' with directory 'd'", exitCode: 1 });
    s.execute("mkdir -p e/notes/x");
    expect(s.execute("mv notes e")).toMatchObject({ stderr: "mv: cannot move 'notes' to 'e/notes': Directory not empty", exitCode: 1 });
    expect(s.execute("mv")).toMatchObject({ stderr: "mv: missing file operand\nTry 'mv --help' for more information.", exitCode: 1 });
    expect(fileEvents(s).slice(1)).toEqual([
      ev("file_created", `${H}/d`),
      ev("file_deleted", `${H}/f`),
      ev("file_created", `${H}/g`),
      ev("file_deleted", `${H}/g`),
      ev("file_created", `${H}/d/g`),
      ev("file_created", `${H}/e`),
      ev("file_created", `${H}/e/notes`),
      ev("file_created", `${H}/e/notes/x`),
    ]);
  });

  it("dans un de ses sous-dossiers : refusé comme GNU ; nlink des deux parents et place occupée cohérents", () => {
    const s = session();
    const vfs = kali(s).vfs;
    s.execute("mkdir -p a/b c; echo 123 > a/f");
    expect(s.execute("mv a a/b")).toMatchObject({ stderr: "mv: cannot move 'a' to a subdirectory of itself, 'a/b/a'", exitCode: 1 });
    expect(s.execute("mv a a")).toMatchObject({ stderr: "mv: cannot move 'a' to a subdirectory of itself, 'a/a'", exitCode: 1 });
    const used = vfs.usage();
    const home = Number(out(s, "stat -c %h ."));
    expect(out(s, "stat -c %h c")).toBe("2\n");
    s.execute("mv a c");
    expect(out(s, "stat -c %h c")).toBe("3\n");
    expect(out(s, "stat -c %h .")).toBe(`${home - 1}\n`);
    expect(vfs.usage()).toBe(used);
    expect(out(s, "cat c/a/f")).toBe("123\n");
  });

  it("/tmp sticky : on ne déplace pas le fichier d'un autre", () => {
    const s = session();
    adminFile(s, "/tmp/x");
    expect(s.execute("mv /tmp/x /tmp/y")).toMatchObject({ stderr: "mv: cannot move '/tmp/x' to '/tmp/y': Operation not permitted", exitCode: 1 });
  });

  it("une seule machine : cp et mv n'agissent que sur le système de fichiers de l'hôte courant", () => {
    const world = makeSshWorld("ssh-ed25519 AAAA deploy@ci");
    const s = makeSession(world);
    s.execute("ssh admin@10.10.0.10");
    s.execute("yes");
    s.execute("S3cret!");
    s.execute("cp notes.txt copie; mv copie /tmp/deplace");
    expect(world.hosts[1].vfs.read("/tmp/deplace")).toBe("mot de passe de db01 : Db01-pass\n");
    expect(world.attacker.vfs.lstat("/tmp/deplace")).toBeNull();
    // Pas de copie distante : « hôte:chemin » n'est qu'un nom de fichier local.
    expect(s.execute("cp notes.txt 10.10.0.2:/tmp/x")).toMatchObject({
      stderr: "cp: cannot create regular file '10.10.0.2:/tmp/x': No such file or directory",
      exitCode: 1,
    });
    expect(world.attacker.vfs.lstat("/tmp/x")).toBeNull();
    expect(s.events.all()).toContainEqual({ type: "file_created", host: "10.10.0.10", path: "/tmp/deplace" });
  });
});

describe("ln -s", () => {
  it("crée un lien ; dans un dossier ; -f ; erreurs ; ln sans -s non simulé", () => {
    const s = session();
    expect(s.execute("ln -s mission.txt lien").exitCode).toBe(0);
    expect(out(s, "ls -l lien")).toBe("lrwxrwxrwx 1 recrue recrue 11 Dec 10 12:00 lien -> mission.txt\n");
    expect(out(s, "cat lien")).toBe("Bienvenue");
    expect(s.execute("ln -s autre lien")).toMatchObject({ stderr: "ln: failed to create symbolic link 'lien': File exists", exitCode: 1 });
    expect(s.execute("ln -sf autre lien").exitCode).toBe(0);
    expect(out(s, "ls -l lien")).toContain(" lien -> autre\n");
    expect(s.execute("ln -s /etc/passwd notes").exitCode).toBe(0);
    expect(out(s, "ls notes")).toBe("passwd\ntodo.txt\n");
    expect(s.execute("ln -s x /etc/x")).toMatchObject({ stderr: "ln: failed to create symbolic link '/etc/x': Permission denied", exitCode: 1 });
    expect(s.execute("ln mission.txt dur").stderr).toContain("(CyberLab)");
    expect(fileEvents(s)).toContainEqual(ev("file_created", `${H}/notes/passwd`));
  });
});

describe("redirections : événements de fichiers", () => {
  it("> crée (file_created une fois), >> et > sur un fichier existant modifient (une fois)", () => {
    const s = session();
    s.execute("echo a > f; echo b > f; echo c >> f; echo d e >> f; echo x > /dev/null");
    s.execute("for i in 1 2 3; do echo $i; done > g");
    // Une émission par ouverture ; les file_modified identiques successifs sont fusionnés (P7-R9).
    expect(fileEvents(s)).toEqual([ev("file_created", `${H}/f`), ev("file_modified", `${H}/f`), ev("file_created", `${H}/g`)]);
    s.execute("echo x > g; echo y >> f");
    expect(fileEvents(s).slice(3)).toEqual([ev("file_modified", `${H}/g`), ev("file_modified", `${H}/f`)]);
  });
});
