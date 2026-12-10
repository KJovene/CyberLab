export type VNode =
  | { kind: "file"; content: string }
  | { kind: "dir"; children: Map<string, VNode> };

export type VfsErrorCode = "ENOENT" | "EISDIR" | "ENOTDIR" | "EEXIST" | "ENOSPC";

/** Taille maximale d'un fichier (caractères) et capacité totale d'un hôte : borne la mémoire d'une partie. */
export const MAX_FILE_SIZE = 256 * 1024;
export const MAX_TOTAL_SIZE = 4 * 1024 * 1024;
/** Périphérique nul, présent sur chaque machine : se lit vide, ce qu'on y écrit est perdu. */
export const DEV_NULL = "/dev/null";

export class VfsError extends Error {
  code: VfsErrorCode;
  constructor(code: VfsErrorCode, path: string) {
    super(`${code}: ${path}`);
    this.name = "VfsError";
    this.code = code;
  }
}

function newDir(): VNode {
  return { kind: "dir", children: new Map() };
}

function parts(abs: string): string[] {
  return abs.split("/").filter(Boolean);
}

export class Vfs {
  private root: VNode = newDir();
  private used = 0;

  static fromRecord(files: Record<string, string>, dirs: string[] = []): Vfs {
    const vfs = new Vfs();
    vfs.mkdirp("/tmp");
    vfs.mkdirp("/dev");
    vfs.write(DEV_NULL, "");
    for (const d of dirs) vfs.mkdirp(d);
    for (const [path, content] of Object.entries(files)) {
      const segs = parts(path);
      vfs.mkdirp("/" + segs.slice(0, -1).join("/"));
      vfs.write("/" + segs.join("/"), content);
    }
    return vfs;
  }

  resolve(cwd: string, path: string, home: string): string {
    let p = path;
    if (p === "~") p = home;
    else if (p.startsWith("~/")) p = home + p.slice(1);
    const full = p.startsWith("/") ? p : `${cwd}/${p}`;
    const out: string[] = [];
    for (const seg of full.split("/")) {
      if (seg === "" || seg === ".") continue;
      if (seg === "..") out.pop();
      else out.push(seg);
    }
    return "/" + out.join("/");
  }

  private lookup(abs: string): VNode | null {
    let node: VNode = this.root;
    for (const seg of parts(abs)) {
      if (node.kind !== "dir") return null;
      const next = node.children.get(seg);
      if (!next) return null;
      node = next;
    }
    return node;
  }

  stat(abs: string): "file" | "dir" | null {
    return this.lookup(abs)?.kind ?? null;
  }

  read(abs: string): string {
    const node = this.lookup(abs);
    if (!node) throw new VfsError("ENOENT", abs);
    if (node.kind === "dir") throw new VfsError("EISDIR", abs);
    return node.content;
  }

  list(abs: string): string[] {
    const node = this.lookup(abs);
    if (!node) throw new VfsError("ENOENT", abs);
    if (node.kind === "file") throw new VfsError("ENOTDIR", abs);
    return [...node.children.keys()].sort();
  }

  write(abs: string, content: string, append = false): void {
    if (abs === DEV_NULL && this.lookup(abs)?.kind === "file") return;
    const segs = parts(abs);
    const name = segs[segs.length - 1];
    if (name === undefined) throw new VfsError("EISDIR", abs);
    const parentPath = "/" + segs.slice(0, -1).join("/");
    const parent = this.lookup(parentPath);
    if (!parent) throw new VfsError("ENOENT", parentPath);
    if (parent.kind === "file") throw new VfsError("ENOTDIR", parentPath);
    const existing = parent.children.get(name);
    if (existing?.kind === "dir") throw new VfsError("EISDIR", abs);
    const old = existing?.kind === "file" ? existing.content.length : 0;
    const prevLen = append ? old : 0;
    const size = prevLen + content.length;
    if (size > MAX_FILE_SIZE || this.used - old + size > MAX_TOTAL_SIZE) throw new VfsError("ENOSPC", abs);
    const prev = append && existing?.kind === "file" ? existing.content : "";
    parent.children.set(name, { kind: "file", content: prev + content });
    this.used += size - old;
  }

  /** Supprime un fichier (jamais un dossier) et libère sa place. */
  remove(abs: string): void {
    const segs = parts(abs);
    const name = segs[segs.length - 1];
    if (name === undefined) throw new VfsError("EISDIR", abs);
    const parent = this.lookup("/" + segs.slice(0, -1).join("/"));
    const node = parent?.kind === "dir" ? parent.children.get(name) : undefined;
    if (!parent || parent.kind !== "dir" || !node) throw new VfsError("ENOENT", abs);
    if (node.kind === "dir") throw new VfsError("EISDIR", abs);
    parent.children.delete(name);
    this.used -= node.content.length;
  }

  mkdirp(abs: string): void {
    let node: VNode = this.root;
    let walked = "";
    for (const seg of parts(abs)) {
      walked += "/" + seg;
      if (node.kind !== "dir") throw new VfsError("ENOTDIR", walked);
      let next = node.children.get(seg);
      if (!next) {
        next = newDir();
        node.children.set(seg, next);
      }
      node = next;
    }
    if (node.kind !== "dir") throw new VfsError("EEXIST", abs);
  }
}
