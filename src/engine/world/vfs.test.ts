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
    expect(vfs.stat("/home")).toBe("dir");
    expect(vfs.stat("/home/recrue/mission.txt")).toBe("file");
    expect(vfs.stat("/nope")).toBeNull();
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
    expect(vfs.stat("/tmp")).toBe("dir");
    vfs.write("/tmp/a", "b");
    vfs.write("/tmp/a", "c", true);
    expect(vfs.read("/tmp/a")).toBe("bc");
  });

  it("n'écrit pas dans un dossier parent absent", () => {
    const vfs = Vfs.fromRecord({});
    expect(codeOf(() => vfs.write("/absent/a", "x"))).toBe("ENOENT");
  });

  it("crée des dossiers vides via dirs et mkdirp", () => {
    const vfs = Vfs.fromRecord({}, ["/srv/empty"]);
    expect(vfs.stat("/srv/empty")).toBe("dir");
    vfs.mkdirp("/x/y/z");
    expect(vfs.stat("/x/y/z")).toBe("dir");
  });

  it("supprime un fichier et libère sa place ; jamais un dossier", () => {
    const vfs = Vfs.fromRecord({ "/d/a": "x".repeat(10) });
    vfs.remove("/d/a");
    expect(vfs.stat("/d/a")).toBeNull();
    expect(vfs.stat("/d")).toBe("dir");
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
