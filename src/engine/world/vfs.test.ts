import { describe, expect, it } from "vitest";
import { Vfs, VfsError } from "./vfs";

const HOME = "/home/recrue";

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof VfsError) return e.code;
    throw e;
  }
  return undefined;
}

describe("Vfs.resolve", () => {
  const vfs = Vfs.fromRecord({});
  it("normalise les chemins relatifs", () => {
    expect(vfs.resolve(HOME, "notes/../mission.txt", HOME)).toBe("/home/recrue/mission.txt");
  });
  it("ne remonte pas au-dessus de la racine", () => {
    expect(vfs.resolve("/", "..", HOME)).toBe("/");
  });
  it("gère ~", () => {
    expect(vfs.resolve("/etc", "~", HOME)).toBe("/home/recrue");
    expect(vfs.resolve("/etc", "~/a", HOME)).toBe("/home/recrue/a");
  });
});

describe("Vfs", () => {
  it("crée les dossiers parents et lit les fichiers", () => {
    const vfs = Vfs.fromRecord({ "/home/recrue/mission.txt": "x" });
    expect(vfs.kind("/home")).toBe("dir");
    expect(vfs.kind("/home/recrue/mission.txt")).toBe("file");
    expect(vfs.kind("/nope")).toBeNull();
    expect(vfs.read("/home/recrue/mission.txt")).toBe("x");
  });

  it("lève les bonnes erreurs", () => {
    const vfs = Vfs.fromRecord({ "/home/recrue/mission.txt": "x" });
    expect(codeOf(() => vfs.read("/home"))).toBe("EISDIR");
    expect(codeOf(() => vfs.read("/nope"))).toBe("ENOENT");
    expect(codeOf(() => vfs.list("/home/recrue/mission.txt"))).toBe("ENOTDIR");
  });

  it("liste les noms triés", () => {
    const vfs = Vfs.fromRecord({ "/d/b": "1", "/d/a": "2" });
    expect(vfs.list("/d")).toEqual(["a", "b"]);
  });

  it("crée toujours /tmp et gère write/append", () => {
    const vfs = Vfs.fromRecord({});
    expect(vfs.kind("/tmp")).toBe("dir");
    vfs.write("/tmp/a", "b");
    vfs.write("/tmp/a", "c", { append: true });
    expect(vfs.read("/tmp/a")).toBe("bc");
  });

  it("n'écrit pas dans un dossier parent absent", () => {
    const vfs = Vfs.fromRecord({});
    expect(codeOf(() => vfs.write("/absent/a", "x"))).toBe("ENOENT");
  });

  it("crée des dossiers vides via dirs et mkdirp", () => {
    const vfs = Vfs.fromRecord({}, ["/srv/empty"]);
    expect(vfs.kind("/srv/empty")).toBe("dir");
    vfs.mkdirp("/x/y/z");
    expect(vfs.kind("/x/y/z")).toBe("dir");
  });

  it("supprime un fichier et libère sa place ; jamais un dossier", () => {
    const vfs = Vfs.fromRecord({ "/d/a": "x".repeat(10) });
    vfs.remove("/d/a");
    expect(vfs.kind("/d/a")).toBeNull();
    expect(vfs.kind("/d")).toBe("dir");
    expect(codeOf(() => vfs.remove("/d/a"))).toBe("ENOENT");
    expect(codeOf(() => vfs.remove("/d"))).toBe("EISDIR");
    // Place libérée : un fichier de la taille maximale de l'hôte peut être écrit à nouveau.
    const big = Vfs.fromRecord({});
    big.write("/tmp/a", "x".repeat(256 * 1024));
    for (let i = 0; i < 15; i++) big.write(`/tmp/b${i}`, "x".repeat(256 * 1024));
    expect(codeOf(() => big.write("/tmp/c", "x"))).toBe("ENOSPC");
    big.remove("/tmp/a");
    expect(codeOf(() => big.write("/tmp/c", "x"))).toBeUndefined();
  });
});

describe("Vfs : propriétaires, droits, liens", () => {
  const alice = { uid: 1001, gid: 1001, groups: [1001], user: "alice" };
  const bob = { uid: 1002, gid: 1002, groups: [1002, 50], user: "bob" };

  function world() {
    const vfs = Vfs.fromRecord({ "/srv/a.txt": "abc", "/etc/hosts": "127.0.0.1 localhost\n" });
    vfs.useClock(() => new Date("2026-12-10T12:00:00Z"));
    vfs.mkdirp("/home/alice", { mode: 0o700 });
    vfs.chown("/home/alice", 1001, 1001);
    vfs.write("/home/alice/secret", "s", { cred: alice, mode: 0o600 });
    return vfs;
  }

  it("nœuds du monde : root:root, fichiers 0644, dossiers 0755, /tmp 1777, /dev/null 0666 ; date de l'horloge", () => {
    const vfs = world();
    expect(vfs.stat("/srv/a.txt")).toMatchObject({ kind: "file", owner: 0, group: 0, mode: 0o644, size: 3, nlink: 1 });
    expect(vfs.stat("/srv")).toMatchObject({ kind: "dir", mode: 0o755, size: 4096, nlink: 2 });
    expect(vfs.stat("/")?.nlink).toBe(2 + 5); // dev, etc, home, srv, tmp
    expect(vfs.stat("/tmp")?.mode).toBe(0o1777);
    expect(vfs.stat("/dev/null")).toMatchObject({ kind: "file", mode: 0o666, size: 0, device: { major: 1, minor: 3 } });
    expect(vfs.stat("/srv/a.txt")?.mtime.toISOString()).toBe("2026-12-10T12:00:00.000Z");
    expect(vfs.stat("/home/alice/secret")).toMatchObject({ owner: 1001, group: 1001, mode: 0o600 });
    // Taille en octets UTF-8.
    vfs.write("/srv/e", "é");
    expect(vfs.stat("/srv/e")?.size).toBe(2);
  });

  it("lecture, liste et traversée refusées à un autre utilisateur (EACCES) ; root passe outre", () => {
    const vfs = world();
    expect(codeOf(() => vfs.read("/home/alice/secret", bob))).toBe("EACCES");
    expect(codeOf(() => vfs.list("/home/alice", bob))).toBe("EACCES");
    expect(vfs.stat("/home/alice/secret", bob)).toBeNull();
    expect(codeOf(() => vfs.inspect("/home/alice/secret", { cred: bob }))).toBe("EACCES");
    expect(vfs.read("/home/alice/secret", alice)).toBe("s");
    expect(vfs.read("/home/alice/secret")).toBe("s");
    expect(vfs.list("/home/alice")).toEqual(["secret"]);
    // Dossier lisible mais pas traversable : les noms, mais pas le contenu.
    vfs.chmod("/home/alice", 0o704, alice);
    expect(vfs.list("/home/alice", bob)).toEqual(["secret"]);
    expect(codeOf(() => vfs.read("/home/alice/secret", bob))).toBe("EACCES");
  });

  it("écriture : droit sur le fichier, ou sur le dossier pour créer ; un fichier créé appartient à son auteur", () => {
    const vfs = world();
    expect(codeOf(() => vfs.write("/srv/a.txt", "x", { cred: bob }))).toBe("EACCES");
    expect(codeOf(() => vfs.write("/srv/nouveau", "x", { cred: bob }))).toBe("EACCES");
    expect(codeOf(() => vfs.mkdirp("/srv/d", { cred: bob }))).toBe("EACCES");
    vfs.write("/tmp/b", "x", { cred: bob, mode: 0o640 });
    expect(vfs.stat("/tmp/b")).toMatchObject({ owner: 1002, group: 1002, mode: 0o640 });
    // Le monde (sans identité) crée au nom du propriétaire du dossier.
    vfs.write("/home/alice/depose", "x");
    expect(vfs.stat("/home/alice/depose")).toMatchObject({ owner: 1001, group: 1001, mode: 0o644 });
    // Groupe : bob est membre du groupe 50.
    vfs.setAttrs("/srv/a.txt", { group: 50, mode: 0o664 });
    vfs.write("/srv/a.txt", "y", { cred: bob, append: true });
    expect(vfs.read("/srv/a.txt")).toBe("abcy");
  });

  it("bit sticky de /tmp : seul le propriétaire (ou root) supprime son fichier (EPERM)", () => {
    const vfs = world();
    vfs.write("/tmp/a", "x", { cred: alice });
    expect(codeOf(() => vfs.remove("/tmp/a", bob))).toBe("EPERM");
    vfs.write("/tmp/b", "x", { cred: bob });
    vfs.remove("/tmp/b", bob);
    vfs.remove("/tmp/a");
    expect(vfs.stat("/tmp/a")).toBeNull();
    expect(codeOf(() => vfs.remove("/srv/a.txt", bob))).toBe("EACCES");
  });

  it("chmod et chown : réservés au propriétaire et à root (EPERM)", () => {
    const vfs = world();
    expect(codeOf(() => vfs.chmod("/srv/a.txt", 0o600, bob))).toBe("EPERM");
    vfs.chmod("/home/alice/secret", 0o640, alice);
    expect(vfs.stat("/home/alice/secret")?.mode).toBe(0o640);
    expect(codeOf(() => vfs.chown("/home/alice/secret", 1002, null, alice))).toBe("EPERM");
    // Le propriétaire peut donner le fichier à un de SES groupes seulement.
    expect(codeOf(() => vfs.chown("/home/alice/secret", null, 50, alice))).toBe("EPERM");
    vfs.chown("/home/alice/secret", 1002, 50);
    expect(vfs.stat("/home/alice/secret")).toMatchObject({ owner: 1002, group: 50 });
    // Un changement de propriétaire retire setuid.
    vfs.chmod("/srv/a.txt", 0o4755);
    vfs.chown("/srv/a.txt", 1001, null);
    expect(vfs.stat("/srv/a.txt")?.mode).toBe(0o755);
  });

  it("liens symboliques : suivis par stat/read/write, pas par lstat ; boucle → ELOOP", () => {
    const vfs = world();
    vfs.symlink("/srv/a.txt", "/srv/lien");
    vfs.symlink("../srv", "/etc/rel");
    expect(vfs.lstat("/srv/lien")).toMatchObject({ kind: "symlink", target: "/srv/a.txt", size: 10, mode: 0o777 });
    expect(vfs.stat("/srv/lien")?.kind).toBe("file");
    expect(vfs.read("/etc/rel/lien")).toBe("abc");
    expect(vfs.realpath("/etc/rel/lien")).toBe("/srv/a.txt");
    vfs.write("/srv/lien", "neuf");
    expect(vfs.read("/srv/a.txt")).toBe("neuf");
    vfs.symlink("/srv/absent", "/srv/casse");
    vfs.write("/srv/casse", "créé par le lien");
    expect(vfs.read("/srv/absent")).toBe("créé par le lien");
    vfs.symlink("/srv/boucle", "/srv/boucle");
    expect(codeOf(() => vfs.read("/srv/boucle"))).toBe("ELOOP");
    expect(codeOf(() => vfs.symlink("x", "/srv/lien"))).toBe("EEXIST");
    vfs.remove("/srv/lien");
    expect(vfs.stat("/srv/a.txt")).not.toBeNull();
  });
});

describe("Vfs : liens (revue)", () => {
  it("un lien créé par le monde prend le propriétaire du dossier ; cible de PATH_MAX octets ou plus refusée", () => {
    const vfs = Vfs.fromRecord({});
    vfs.mkdirp("/home/alice");
    vfs.chown("/home/alice", 1001, 1001);
    vfs.symlink("/etc", "/home/alice/lien");
    expect(vfs.lstat("/home/alice/lien")).toMatchObject({ kind: "symlink", owner: 1001, group: 1001 });
    expect(codeOf(() => vfs.symlink("x".repeat(4096), "/tmp/long"))).toBe("ENAMETOOLONG");
    vfs.symlink("x".repeat(4095), "/tmp/limite");
    expect(vfs.lstat("/tmp/limite")?.size).toBe(4095);
  });
});

describe("Vfs : opérations de fichiers (Task 5)", () => {
  const user = { uid: 1000, gid: 1000, groups: [1000], user: "recrue" };
  const other = { uid: 1001, gid: 1001, groups: [1001], user: "admin" };

  it("mkdir : un seul niveau, parent requis, droits du dossier parent, nlink et date du parent", () => {
    const vfs = Vfs.fromRecord({}, ["/home/recrue"]);
    vfs.chown("/home/recrue", 1000, 1000);
    expect(codeOf(() => vfs.mkdir("/home/recrue/a/b", { cred: user }))).toBe("ENOENT");
    vfs.mkdir("/home/recrue/a", { cred: user, mode: 0o700 });
    expect(vfs.stat("/home/recrue/a")).toMatchObject({ kind: "dir", owner: 1000, mode: 0o700, nlink: 2 });
    expect(vfs.stat("/home/recrue")?.nlink).toBe(3);
    expect(codeOf(() => vfs.mkdir("/home/recrue/a", { cred: user }))).toBe("EEXIST");
    expect(codeOf(() => vfs.mkdir("/home/x", { cred: user }))).toBe("EACCES");
  });

  it("rmdir : dossier vide seulement ; nlink du parent et place occupée rétablis", () => {
    const vfs = Vfs.fromRecord({ "/srv/d/f": "12345" });
    const before = vfs.usage();
    expect(vfs.stat("/srv")?.nlink).toBe(3);
    expect(codeOf(() => vfs.rmdir("/srv/d"))).toBe("ENOTEMPTY");
    expect(codeOf(() => vfs.rmdir("/srv/d/f"))).toBe("ENOTDIR");
    expect(codeOf(() => vfs.rmdir("/srv/absent"))).toBe("ENOENT");
    expect(codeOf(() => vfs.rmdir("/"))).toBe("EBUSY");
    expect(codeOf(() => vfs.rmdir("/srv/d", user))).toBe("EACCES");
    vfs.remove("/srv/d/f");
    expect(vfs.usage()).toBe(before - 5);
    vfs.rmdir("/srv/d");
    expect(vfs.stat("/srv/d")).toBeNull();
    expect(vfs.stat("/srv")?.nlink).toBe(2);
  });

  it("rmdir et rename dans un dossier sticky : seul le propriétaire (ou root)", () => {
    const vfs = Vfs.fromRecord({});
    vfs.mkdir("/tmp/d", { cred: other });
    vfs.write("/tmp/f", "x", { cred: other });
    expect(codeOf(() => vfs.rmdir("/tmp/d", user))).toBe("EPERM");
    expect(codeOf(() => vfs.rename("/tmp/f", "/tmp/g", user))).toBe("EPERM");
    vfs.rename("/tmp/f", "/tmp/g", other);
    vfs.rmdir("/tmp/d", other);
    expect(vfs.stat("/tmp/g")?.owner).toBe(1001);
  });

  it("rename : déplace un sous-arbre (nlink des deux parents, place inchangée), refuse les cas du noyau", () => {
    const vfs = Vfs.fromRecord({ "/a/d/f": "abc", "/a/x": "1", "/b/vide/.keep": "" }, ["/b/plein/sous"]);
    const used = vfs.usage();
    expect([vfs.stat("/a")?.nlink, vfs.stat("/b")?.nlink]).toEqual([3, 4]);
    vfs.rename("/a/d", "/b/d");
    expect([vfs.stat("/a")?.nlink, vfs.stat("/b")?.nlink]).toEqual([2, 5]);
    expect(vfs.read("/b/d/f")).toBe("abc");
    expect(vfs.usage()).toBe(used);
    expect(codeOf(() => vfs.rename("/b/d", "/b/d/sous"))).toBe("EINVAL");
    expect(codeOf(() => vfs.rename("/a/x", "/b/d"))).toBe("EISDIR");
    expect(codeOf(() => vfs.rename("/b/d", "/a/x"))).toBe("ENOTDIR");
    expect(codeOf(() => vfs.rename("/b/d", "/b/plein"))).toBe("ENOTEMPTY");
    expect(codeOf(() => vfs.rename("/a/absent", "/b/y"))).toBe("ENOENT");
    expect(codeOf(() => vfs.rename("/a/x", "/nulle/part"))).toBe("ENOENT");
    expect(codeOf(() => vfs.rename("/a/x", "/b/y", user))).toBe("EACCES");
    // Remplace un fichier (place libérée) et un dossier vide.
    vfs.write("/b/y", "123456");
    vfs.rename("/a/x", "/b/y");
    expect(vfs.read("/b/y")).toBe("1");
    expect(vfs.usage()).toBe(used);
  });

  it("touch : crée (umask appliqué par l'appelant) ou met à jour la date ; droits de Linux", () => {
    let now = new Date("2026-12-10T12:00:00Z");
    const vfs = Vfs.fromRecord({ "/srv/f": "x" }, ["/home/recrue"]);
    vfs.useClock(() => now);
    vfs.chown("/home/recrue", 1000, 1000);
    expect(vfs.touch("/home/recrue/n", { cred: user, mode: 0o600 })).toBe(true);
    expect(vfs.stat("/home/recrue/n")).toMatchObject({ kind: "file", size: 0, mode: 0o600, owner: 1000 });
    now = new Date("2026-12-11T08:00:00Z");
    expect(vfs.touch("/home/recrue/n", { cred: user })).toBe(false);
    expect(vfs.stat("/home/recrue/n")?.mtime).toEqual(now);
    expect(codeOf(() => vfs.touch("/srv/f", { cred: user }))).toBe("EACCES");
    expect(codeOf(() => vfs.touch("/srv/g", { cred: user }))).toBe("EACCES");
    expect(codeOf(() => vfs.touch("/nulle/g", { cred: user }))).toBe("ENOENT");
  });

  it("chemins trop longs : ENAMETOOLONG (PATH_MAX, NAME_MAX)", () => {
    const vfs = Vfs.fromRecord({});
    expect(codeOf(() => vfs.mkdir("/tmp/" + "a".repeat(256)))).toBe("ENAMETOOLONG");
    expect(codeOf(() => vfs.write("/tmp/" + "a/".repeat(2048) + "f", ""))).toBe("ENAMETOOLONG");
    vfs.mkdir("/tmp/" + "a".repeat(255));
  });
});
