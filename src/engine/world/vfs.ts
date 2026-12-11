import { canExec, canRead, canWrite, ROOT, S_ISGID, S_ISUID, S_ISVTX, type Cred } from "./perm";

export type { Cred } from "./perm";

/** Périphérique (fichier spécial en mode caractère) : numéros majeur et mineur affichés par `ls -l`. */
export interface Device {
  major: number;
  minor: number;
}

interface Meta {
  owner: number;
  group: number;
  /** Bits de droits et bits spéciaux (07777), sans le type. */
  mode: number;
  /** Date de modification (ms) ; `UNSET` tant que l'horloge du monde n'est pas branchée. */
  mtime: number;
  ino: number;
}

/** `bytes` : taille UTF-8 du contenu, tenue à jour à chaque écriture (stat en temps constant). */
type FileNode = Meta & {
  kind: "file";
  content: string;
  bytes: number;
  device?: Device;
  /** Réécritures complètes (troncature, `>`, `cp`…) depuis sa création, sans les ajouts (`>>`). */
  rewrites?: number;
};
/** `subdirs` : nombre de sous-dossiers (nombre de liens affiché par `ls -l`). */
type DirNode = Meta & { kind: "dir"; children: Map<string, VNode>; subdirs: number };
type LinkNode = Meta & { kind: "symlink"; target: string };
export type VNode = FileNode | DirNode | LinkNode;

/** Ce que `stat`/`lstat` renvoient d'un nœud. */
export interface NodeInfo {
  kind: "file" | "dir" | "symlink";
  owner: number;
  group: number;
  mode: number;
  mtime: Date;
  /** Octets (UTF-8) d'un fichier, 4096 pour un dossier, longueur de la cible d'un lien, 0 pour un périphérique. */
  size: number;
  /** Cible d'un lien symbolique. */
  target?: string;
  /** Fichier spécial (`/dev/null`). */
  device?: Device;
  /** Nombre de liens : 1 pour un fichier, 2 + sous-dossiers pour un dossier. */
  nlink: number;
  ino: number;
}

export type VfsErrorCode =
  | "ENOENT"
  | "EISDIR"
  | "ENOTDIR"
  | "EEXIST"
  | "ENOSPC"
  | "EACCES"
  | "EPERM"
  | "ELOOP"
  | "ENAMETOOLONG"
  | "ENOTEMPTY"
  | "EINVAL"
  | "EBUSY";

/** Taille maximale d'un fichier (caractères) et capacité totale d'un hôte : borne la mémoire d'une partie. */
export const MAX_FILE_SIZE = 256 * 1024;
export const MAX_TOTAL_SIZE = 4 * 1024 * 1024;
/** Nœuds (fichiers, dossiers, liens) d'un hôte au plus (Ruling P7-R6) : comme un disque sans inode libre. */
export const MAX_NODES = 10_000;
/** Périphérique nul, présent sur chaque machine : se lit vide, ce qu'on y écrit est perdu. */
export const DEV_NULL = "/dev/null";
/** Longueur maximale d'un chemin, et donc de la cible d'un lien (`PATH_MAX` de Linux). */
export const PATH_MAX = 4096;
/** Longueur maximale d'un nom (un composant de chemin, `NAME_MAX` de Linux). */
export const NAME_MAX = 255;
/** Liens symboliques suivis au plus pour résoudre un chemin (comme Linux). */
const MAX_SYMLINKS = 40;
/** Date d'un nœud créé avant que l'horloge du monde ne soit branchée (`useClock` la remplace). */
const UNSET = -1;
const DEFAULT_MTIME = Date.UTC(2026, 0, 1);

/** Message d'erreur des outils GNU pour un code du VFS (`strerror`). */
export function vfsMessage(code: VfsErrorCode): string {
  switch (code) {
    case "ENOENT":
      return "No such file or directory";
    case "EISDIR":
      return "Is a directory";
    case "ENOTDIR":
      return "Not a directory";
    case "EEXIST":
      return "File exists";
    case "ENOSPC":
      return "No space left on device";
    case "EACCES":
      return "Permission denied";
    case "EPERM":
      return "Operation not permitted";
    case "ELOOP":
      return "Too many levels of symbolic links";
    case "ENAMETOOLONG":
      return "File name too long";
    case "ENOTEMPTY":
      return "Directory not empty";
    case "EINVAL":
      return "Invalid argument";
    case "EBUSY":
      return "Device or resource busy";
  }
}

export class VfsError extends Error {
  code: VfsErrorCode;
  constructor(code: VfsErrorCode, path: string) {
    super(`${code}: ${path}`);
    this.name = "VfsError";
    this.code = code;
  }
}

function parts(abs: string): string[] {
  return abs.split("/").filter(Boolean);
}

const join = (dir: string, name: string) => (dir === "/" ? `/${name}` : `${dir}/${name}`);

/** Octets UTF-8 d'un texte (sans allouer). */
function byteLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/**
 * Place comptée dans la capacité de l'hôte et nombre de nœuds d'un sous-arbre (un dossier : tout son
 * contenu ; parcours sans récursion).
 */
function measure(n: VNode): { weight: number; nodes: number } {
  let weight = 0;
  let nodes = 0;
  const stack: VNode[] = [n];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    nodes++;
    if (cur.kind === "file") weight += cur.content.length;
    else if (cur.kind === "symlink") weight += cur.target.length;
    else for (const c of cur.children.values()) stack.push(c);
  }
  return { weight, nodes };
}

/** Linux : un chemin de `PATH_MAX` octets ou plus est refusé (vérifié une fois par appel). */
function checkPath(abs: string): void {
  if (abs.length >= PATH_MAX / 4 && byteLength(abs) >= PATH_MAX) throw new VfsError("ENAMETOOLONG", abs);
}

/** Linux : un nom (composant) de plus de `NAME_MAX` octets est refusé. */
function checkName(abs: string, name: string): void {
  if (name.length > NAME_MAX / 4 && byteLength(name) > NAME_MAX) throw new VfsError("ENAMETOOLONG", abs);
}

export interface WriteOptions {
  /** Ajoute à la fin (`>>`) au lieu de remplacer. */
  append?: boolean;
  /**
   * Identité de l'écrivain ; absente = le monde (droits de root) : un fichier créé prend alors le
   * propriétaire et le groupe de son dossier (root dans les dossiers du système).
   */
  cred?: Cred;
  /** Droits d'un fichier créé (déjà masqués par l'umask) ; 0644 par défaut. */
  mode?: number;
}

export class Vfs {
  private ino = 2;
  private clock: (() => Date) | null = null;
  private root: DirNode = this.newDir(ROOT, 0o755);
  private used = 0;
  /** Nœuds de la machine (fichiers, dossiers, liens ; la racine exceptée). */
  private nodes = 0;
  /** Composants de chemin parcourus depuis la création (coût des résolutions, pour le budget d'une ligne). */
  private steps = 0;

  static fromRecord(files: Record<string, string>, dirs: string[] = []): Vfs {
    const vfs = new Vfs();
    vfs.mkdirp("/tmp");
    vfs.root.children.get("tmp")!.mode = 0o1777;
    vfs.mkdirp("/dev");
    const dev = vfs.root.children.get("dev") as DirNode;
    vfs.attach(dev, "null", { ...vfs.meta(ROOT, 0o666), kind: "file", content: "", bytes: 0, device: { major: 1, minor: 3 } });
    for (const d of dirs) vfs.mkdirp(d);
    for (const [path, content] of Object.entries(files)) {
      const segs = parts(path);
      vfs.mkdirp("/" + segs.slice(0, -1).join("/"));
      vfs.write("/" + segs.join("/"), content);
    }
    return vfs;
  }

  /**
   * Branche l'horloge du monde : les dates de modification viennent d'elle. Les nœuds créés avant
   * (fichiers du monde) prennent la date du branchement.
   */
  useClock(clock: () => Date): void {
    if (this.clock === clock) return;
    this.clock = clock;
    const now = clock().getTime();
    // Parcours sans récursion (profondeur des dossiers quelconque, P7-R23).
    const stack: VNode[] = [this.root];
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (n.mtime === UNSET) n.mtime = now;
      if (n.kind === "dir") for (const c of n.children.values()) stack.push(c);
    }
  }

  private now(): number {
    return this.clock ? this.clock().getTime() : UNSET;
  }

  private meta(cred: Cred, mode: number, group = cred.gid): Meta {
    return { owner: cred.uid, group, mode, mtime: this.now(), ino: this.ino++ };
  }

  /** Propriétaire d'un nœud créé : `cred`, ou pour le monde (sans `cred`) celui du dossier parent. */
  private creator(cred: Cred | undefined, parent: DirNode): Cred {
    return cred ?? { uid: parent.owner, gid: parent.group, groups: [parent.group], user: "" };
  }

  private newDir(cred: Cred, mode: number, group = cred.gid): DirNode {
    return { ...this.meta(cred, mode, group), kind: "dir", children: new Map(), subdirs: 0 };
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

  /**
   * Résout `abs` comme le noyau : traversée de chaque dossier (droit `x` de `cred`), liens symboliques
   * suivis (le dernier composant seulement avec `follow`). Renvoie le nœud et son chemin réel.
   */
  private walk(abs: string, cred: Cred, follow: boolean): { node: VNode; path: string } {
    checkPath(abs);
    let segs = parts(abs);
    let stack: DirNode[] = [this.root];
    let names: string[] = [];
    let node: VNode = this.root;
    let hops = 0;
    let i = 0;
    while (i < segs.length) {
      this.steps++;
      const dir = stack[stack.length - 1];
      if (!canExec(dir, cred)) throw new VfsError("EACCES", abs);
      const name = segs[i];
      if (name === "." || name === "..") {
        if (name === ".." && stack.length > 1) {
          stack.pop();
          names.pop();
        }
        node = stack[stack.length - 1];
        i++;
        continue;
      }
      checkName(abs, name);
      const child = dir.children.get(name);
      if (!child) throw new VfsError("ENOENT", abs);
      const last = i === segs.length - 1;
      if (child.kind === "symlink" && (!last || follow)) {
        if (++hops > MAX_SYMLINKS) throw new VfsError("ELOOP", abs);
        if (child.target.startsWith("/")) {
          stack = [this.root];
          names = [];
          node = this.root;
        } else node = dir;
        segs = [...parts(child.target), ...segs.slice(i + 1)];
        i = 0;
        continue;
      }
      if (!last && child.kind !== "dir") throw new VfsError("ENOTDIR", abs);
      if (child.kind === "dir") stack.push(child);
      names.push(name);
      node = child;
      i++;
    }
    return { node, path: "/" + names.join("/") };
  }

  /** Dossier parent (réel) de `abs` et nom du dernier composant ; le parent doit être traversable. */
  private walkParent(abs: string, cred: Cred): { parent: DirNode; dirPath: string; name: string } {
    const segs = parts(abs);
    const name = segs[segs.length - 1];
    if (name === undefined) throw new VfsError("EISDIR", abs);
    checkName(abs, name);
    const { node, path } = this.walk("/" + segs.slice(0, -1).join("/"), cred, true);
    if (node.kind !== "dir") throw new VfsError("ENOTDIR", abs);
    if (!canExec(node, cred)) throw new VfsError("EACCES", abs);
    return { parent: node, dirPath: path, name };
  }

  /** Comme `walkParent`, mais en suivant un éventuel lien final (écriture à travers un lien). */
  private walkTarget(abs: string, cred: Cred): { parent: DirNode; name: string; node: VNode | undefined } {
    let target = abs;
    for (let hops = 0; ; hops++) {
      const { parent, dirPath, name } = this.walkParent(target, cred);
      const node = parent.children.get(name);
      if (node?.kind !== "symlink") return { parent, name, node };
      if (hops >= MAX_SYMLINKS) throw new VfsError("ELOOP", abs);
      target = node.target.startsWith("/") ? node.target : `${dirPath}/${node.target}`;
    }
  }

  private info(node: VNode): NodeInfo {
    const base = {
      kind: node.kind,
      owner: node.owner,
      group: node.group,
      mode: node.mode,
      mtime: new Date(node.mtime === UNSET ? DEFAULT_MTIME : node.mtime),
      ino: node.ino,
    };
    if (node.kind === "dir") {
      return { ...base, size: 4096, nlink: 2 + node.subdirs };
    }
    if (node.kind === "symlink") return { ...base, size: byteLength(node.target), target: node.target, nlink: 1 };
    if (node.device) return { ...base, size: 0, device: node.device, nlink: 1 };
    return { ...base, size: node.bytes, nlink: 1 };
  }

  /** Informations d'un nœud (lien suivi avec `follow`) ; lève l'erreur du noyau (`ENOENT`, `EACCES`…). */
  inspect(abs: string, opts: { cred?: Cred; follow?: boolean } = {}): NodeInfo {
    return this.info(this.walk(abs, opts.cred ?? ROOT, opts.follow ?? true).node);
  }

  /**
   * Opérande écrit avec un `/` final (`f/`) : comme pour le noyau, il doit désigner un dossier (un lien
   * vers un dossier est suivi). Lève `ENOTDIR` s'il existe sans être un dossier ; sinon ne fait rien
   * (l'erreur d'accès éventuelle vient de l'opération elle-même).
   */
  checkSlash(path: string, abs: string, cred: Cred = ROOT): void {
    if (!path.endsWith("/") || abs === "/") return;
    const info = this.stat(abs, cred);
    if (info && info.kind !== "dir") throw new VfsError("ENOTDIR", abs);
  }

  /** Informations d'un nœud, liens suivis (`stat`) ; `null` s'il est introuvable ou inaccessible. */
  stat(abs: string, cred: Cred = ROOT): NodeInfo | null {
    try {
      return this.inspect(abs, { cred, follow: true });
    } catch (e) {
      if (e instanceof VfsError) return null;
      throw e;
    }
  }

  /** Comme `stat`, sans suivre un lien final (`lstat`). */
  lstat(abs: string, cred: Cred = ROOT): NodeInfo | null {
    try {
      return this.inspect(abs, { cred, follow: false });
    } catch (e) {
      if (e instanceof VfsError) return null;
      throw e;
    }
  }

  /** Type d'un nœud (liens suivis), ou `null` s'il est introuvable ou inaccessible. */
  kind(abs: string, cred: Cred = ROOT): "file" | "dir" | null {
    try {
      const k = this.walk(abs, cred, true).node.kind;
      return k === "symlink" ? null : k;
    } catch (e) {
      if (e instanceof VfsError) return null;
      throw e;
    }
  }

  /** Chemin réel (liens résolus) d'un nœud existant. */
  realpath(abs: string, cred: Cred = ROOT): string {
    return this.walk(abs, cred, true).path;
  }

  read(abs: string, cred: Cred = ROOT): string {
    const { node } = this.walk(abs, cred, true);
    if (!canRead(node, cred)) throw new VfsError("EACCES", abs);
    if (node.kind === "dir") throw new VfsError("EISDIR", abs);
    if (node.kind !== "file") throw new VfsError("ENOENT", abs);
    return node.device ? "" : node.content;
  }

  /**
   * Version d'écriture d'un fichier (sans contrôle de droits) : numéro de nœud, réécritures complètes et
   * contenu ; `null` s'il n'existe pas ou n'est pas un fichier ordinaire. Comparée avant et après une
   * opération, elle dit ce qui a été écrit : tout le contenu (nœud ou réécritures changés), ou seulement ce qui
   * a été ajouté à la fin.
   */
  writeState(abs: string): { ino: number; rewrites: number; content: string } | null {
    let node: VNode | undefined;
    try {
      node = this.walk(abs, ROOT, false).node;
    } catch (e) {
      if (e instanceof VfsError) return null;
      throw e;
    }
    if (node?.kind !== "file" || node.device) return null;
    return { ino: node.ino, rewrites: node.rewrites ?? 0, content: node.content };
  }

  /** Noms d'un dossier, triés ; il faut le droit de lecture du dossier. */
  list(abs: string, cred: Cred = ROOT): string[] {
    const { node } = this.walk(abs, cred, true);
    if (node.kind !== "dir") throw new VfsError("ENOTDIR", abs);
    if (!canRead(node, cred)) throw new VfsError("EACCES", abs);
    return [...node.children.keys()].sort();
  }

  /**
   * Écrit un fichier (créé s'il n'existe pas : droit d'écriture du dossier, propriétaire `cred`). Un
   * fichier existant garde ses droits et son propriétaire ; il faut le droit d'écriture sur lui.
   */
  write(abs: string, content: string, opts: WriteOptions = {}): void {
    const cred = opts.cred ?? ROOT;
    const { parent, name, node: existing } = this.walkTarget(abs, cred);
    if (existing?.kind === "dir") throw new VfsError("EISDIR", abs);
    if (existing && !canWrite(existing, cred)) throw new VfsError("EACCES", abs);
    if (existing?.kind === "file" && existing.device) return;
    if (!existing && !canWrite(parent, cred)) throw new VfsError("EACCES", abs);
    const old = existing?.kind === "file" ? existing.content.length : 0;
    const prevLen = opts.append ? old : 0;
    const size = prevLen + content.length;
    if (size > MAX_FILE_SIZE || this.used - old + size > MAX_TOTAL_SIZE) throw new VfsError("ENOSPC", abs);
    if (existing?.kind === "file") {
      existing.bytes = (opts.append ? existing.bytes : 0) + byteLength(content);
      existing.content = (opts.append ? existing.content : "") + content;
      if (!opts.append) existing.rewrites = (existing.rewrites ?? 0) + 1;
      if (!opts.append || content !== "") existing.mtime = this.now();
      this.used += size - old;
    } else {
      const owner = this.creator(opts.cred, parent);
      const group = parent.mode & S_ISGID ? parent.group : owner.gid;
      this.attach(parent, name, { ...this.meta(owner, opts.mode ?? 0o644, group), kind: "file", content, bytes: byteLength(content) });
    }
  }

  /**
   * Ajoute un nœud à un dossier : place occupée, nombre de nœuds (au-delà de `MAX_NODES`, `ENOSPC` comme
   * un système de fichiers sans inode libre), sous-dossiers, date du dossier.
   */
  private attach(parent: DirNode, name: string, node: VNode): void {
    const m = measure(node);
    if (this.nodes + m.nodes > MAX_NODES) throw new VfsError("ENOSPC", name);
    parent.children.set(name, node);
    if (node.kind === "dir") parent.subdirs++;
    this.used += m.weight;
    this.nodes += m.nodes;
    parent.mtime = this.now();
  }

  /** Retire un nœud (et tout son contenu) d'un dossier : place libérée, sous-dossiers, date du dossier. */
  private detach(parent: DirNode, name: string): void {
    const node = parent.children.get(name);
    if (!node) return;
    parent.children.delete(name);
    if (node.kind === "dir") parent.subdirs--;
    const m = measure(node);
    this.used -= m.weight;
    this.nodes -= m.nodes;
    parent.mtime = this.now();
  }

  /**
   * Supprime un fichier ou un lien (jamais un dossier) et libère sa place : droit d'écriture du dossier ;
   * dans un dossier « sticky » (`/tmp`), seul le propriétaire du fichier ou du dossier (ou root) le peut.
   */
  remove(abs: string, cred: Cred = ROOT): void {
    const { parent, name } = this.walkParent(abs, cred);
    const node = parent.children.get(name);
    if (!node) throw new VfsError("ENOENT", abs);
    if (node.kind === "dir") throw new VfsError("EISDIR", abs);
    this.mayDelete(parent, node, cred, abs);
    this.detach(parent, name);
  }

  /** Droit de retirer `node` de `parent` (`unlink`, `rmdir`, `rename`) : écriture du dossier, règle du bit sticky. */
  private mayDelete(parent: DirNode, node: VNode, cred: Cred, abs: string): void {
    if (!canWrite(parent, cred)) throw new VfsError("EACCES", abs);
    if (parent.mode & S_ISVTX && cred.uid !== 0 && cred.uid !== node.owner && cred.uid !== parent.owner) {
      throw new VfsError("EPERM", abs);
    }
  }

  /** Supprime un dossier vide (`rmdir`) : mêmes droits qu'un fichier ; `/` est occupé (`EBUSY`). */
  rmdir(abs: string, cred: Cred = ROOT): void {
    if (parts(abs).length === 0) throw new VfsError("EBUSY", abs);
    const { parent, name } = this.walkParent(abs, cred);
    const node = parent.children.get(name);
    if (!node) throw new VfsError("ENOENT", abs);
    if (node.kind !== "dir") throw new VfsError("ENOTDIR", abs);
    this.mayDelete(parent, node, cred, abs);
    if (node.children.size > 0) throw new VfsError("ENOTEMPTY", abs);
    this.detach(parent, name);
  }

  /**
   * Renomme ou déplace un nœud (`rename(2)`, liens non suivis) : droits d'écriture des deux dossiers, bit
   * sticky, remplacement d'un fichier par un fichier ou d'un dossier vide par un dossier. Un dossier ne
   * va pas dans son propre sous-arbre (`EINVAL`) ; un non-root qui le change de dossier doit pouvoir
   * l'écrire (son `..` change). Place occupée inchangée (sauf le nœud remplacé, libéré).
   */
  rename(src: string, dst: string, cred: Cred = ROOT): void {
    if (parts(src).length === 0) throw new VfsError("EBUSY", src);
    if (parts(dst).length === 0) throw new VfsError("EBUSY", dst);
    const from = this.walkParent(src, cred);
    const node = from.parent.children.get(from.name);
    if (!node) throw new VfsError("ENOENT", src);
    const to = this.walkParent(dst, cred);
    const srcReal = join(from.dirPath, from.name);
    if (node.kind === "dir" && (to.dirPath === srcReal || to.dirPath.startsWith(srcReal + "/"))) throw new VfsError("EINVAL", dst);
    const target = to.parent.children.get(to.name);
    if (target === node) return;
    if (target) {
      if (node.kind === "dir" && target.kind !== "dir") throw new VfsError("ENOTDIR", dst);
      if (node.kind !== "dir" && target.kind === "dir") throw new VfsError("EISDIR", dst);
    }
    this.mayDelete(from.parent, node, cred, src);
    if (!canWrite(to.parent, cred)) throw new VfsError("EACCES", dst);
    if (target) this.mayDelete(to.parent, target, cred, dst);
    if (target?.kind === "dir" && target.children.size > 0) throw new VfsError("ENOTEMPTY", dst);
    if (node.kind === "dir" && from.parent !== to.parent && cred.uid !== 0 && !canWrite(node, cred)) throw new VfsError("EACCES", src);
    if (target) this.detach(to.parent, to.name);
    // Déplacement sans recalcul de la place occupée : le sous-arbre reste sur la même machine.
    from.parent.children.delete(from.name);
    to.parent.children.set(to.name, node);
    if (node.kind === "dir") {
      from.parent.subdirs--;
      to.parent.subdirs++;
    }
    from.parent.mtime = to.parent.mtime = this.now();
  }

  /** Crée un seul dossier (`mkdir`) : le parent doit exister ; propriétaire `cred`, droits `mode` (0755). */
  mkdir(abs: string, opts: { cred?: Cred; mode?: number } = {}): void {
    const cred = opts.cred ?? ROOT;
    if (parts(abs).length === 0) throw new VfsError("EEXIST", abs);
    const { parent, name } = this.walkParent(abs, cred);
    if (parent.children.has(name)) throw new VfsError("EEXIST", abs);
    if (!canWrite(parent, cred)) throw new VfsError("EACCES", abs);
    const sgid = parent.mode & S_ISGID;
    const owner = this.creator(opts.cred, parent);
    this.attach(parent, name, this.newDir(owner, (opts.mode ?? 0o755) | sgid, sgid ? parent.group : owner.gid));
  }

  /**
   * `touch` : met la date d'un nœud existant à maintenant (propriétaire, root ou droit d'écriture, comme
   * `utimensat`), ou crée un fichier vide (`mode`, déjà masqué). Renvoie vrai si le fichier a été créé.
   */
  touch(abs: string, opts: { cred?: Cred; mode?: number } = {}): boolean {
    const cred = opts.cred ?? ROOT;
    const { node } = this.walkTarget(abs, cred);
    if (!node) {
      this.write(abs, "", { cred: opts.cred, mode: opts.mode });
      return true;
    }
    if (cred.uid !== 0 && cred.uid !== node.owner && !canWrite(node, cred)) throw new VfsError("EACCES", abs);
    node.mtime = this.now();
    return false;
  }

  /** Date de modification imposée (`cp -p`, `touch -d`) : réservée au propriétaire et à root (lien suivi). */
  utime(abs: string, mtime: Date, cred: Cred = ROOT): void {
    const { node } = this.walk(abs, cred, true);
    if (cred.uid !== 0 && cred.uid !== node.owner) throw new VfsError("EPERM", abs);
    node.mtime = mtime.getTime();
  }

  /** Place occupée sur la machine (caractères des fichiers et cibles des liens), pour `df`. */
  usage(): number {
    return this.used;
  }

  /**
   * Crée les dossiers manquants du chemin (le dernier avec `mode`, les autres avec `parentMode` ; 0755 par
   * défaut ; propriétaire `cred`).
   */
  mkdirp(abs: string, opts: { cred?: Cred; mode?: number; parentMode?: number } = {}): void {
    const cred = opts.cred ?? ROOT;
    let walked = "";
    for (const seg of parts(abs)) {
      walked += "/" + seg;
      let node: VNode | null;
      try {
        node = this.walk(walked, cred, true).node;
      } catch (e) {
        if (!(e instanceof VfsError) || e.code !== "ENOENT") throw e;
        node = null;
      }
      if (node && node.kind !== "dir") throw new VfsError(walked === "/" + parts(abs).join("/") ? "EEXIST" : "ENOTDIR", walked);
      if (node) continue;
      const { parent, name } = this.walkParent(walked, cred);
      if (parent.children.has(name)) throw new VfsError("EEXIST", walked); // lien cassé
      if (!canWrite(parent, cred)) throw new VfsError("EACCES", walked);
      const sgid = parent.mode & S_ISGID;
      const owner = this.creator(opts.cred, parent);
      // Comme `mkdir -p -m` : seul le dernier dossier reçoit `mode`, les intermédiaires 0755.
      const last = walked === "/" + parts(abs).join("/");
      this.attach(parent, name, this.newDir(owner, ((last ? opts.mode : opts.parentMode) ?? 0o755) | sgid, sgid ? parent.group : owner.gid));
    }
  }

  /**
   * Crée un lien symbolique `abs` vers `target` (droits 0777, comme Linux ; cible de `PATH_MAX` octets au
   * plus). Sans `cred` (le monde), il prend le propriétaire du dossier, comme un fichier.
   */
  symlink(target: string, abs: string, cred?: Cred): void {
    const who = cred ?? ROOT;
    if (byteLength(target) >= PATH_MAX) throw new VfsError("ENAMETOOLONG", abs);
    const { parent, name } = this.walkParent(abs, who);
    if (parent.children.has(name)) throw new VfsError("EEXIST", abs);
    if (!canWrite(parent, who)) throw new VfsError("EACCES", abs);
    if (this.used + target.length > MAX_TOTAL_SIZE) throw new VfsError("ENOSPC", abs);
    this.attach(parent, name, { ...this.meta(this.creator(cred, parent), 0o777), kind: "symlink", target });
  }

  /**
   * `chmod` : seul le propriétaire (ou root) change les droits. Un non-root qui n'est pas du groupe du
   * fichier ne peut pas y poser le bit setgid (il est retiré sans erreur, comme Linux).
   */
  chmod(abs: string, mode: number, cred: Cred = ROOT): void {
    const { node } = this.walk(abs, cred, true);
    if (cred.uid !== 0 && cred.uid !== node.owner) throw new VfsError("EPERM", abs);
    let m = mode & 0o7777;
    if (cred.uid !== 0 && node.kind !== "dir" && !cred.groups.includes(node.group) && cred.gid !== node.group) m &= ~S_ISGID;
    node.mode = m;
  }

  /**
   * `chown` (`null` : inchangé). Changer de propriétaire est réservé à root ; le propriétaire peut donner
   * le fichier à un de ses groupes. Comme Linux, un fichier change de propriétaire ou de groupe perd ses
   * bits setuid (et setgid s'il est exécutable par le groupe).
   */
  chown(abs: string, owner: number | null, group: number | null, cred: Cred = ROOT, follow = true): void {
    const { node } = this.walk(abs, cred, follow);
    if (cred.uid !== 0) {
      // Comme Linux : seul le propriétaire (ou root) appelle chown, même sans rien changer.
      if (cred.uid !== node.owner) throw new VfsError("EPERM", abs);
      if (owner !== null && owner !== node.owner) throw new VfsError("EPERM", abs);
      if (group !== null && group !== node.group && cred.gid !== group && !cred.groups.includes(group)) throw new VfsError("EPERM", abs);
    }
    if (owner !== null) node.owner = owner;
    if (group !== null) node.group = group;
    if (node.kind === "file" && (owner !== null || group !== null)) {
      node.mode &= ~S_ISUID;
      if (node.mode & 0o010) node.mode &= ~S_ISGID;
    }
  }

  /** Préparation d'un monde (sans contrôle) : propriétaire, groupe, droits ou date d'un nœud (lien non suivi). */
  setAttrs(abs: string, attrs: { owner?: number; group?: number; mode?: number; mtime?: Date }): void {
    const { node } = this.walk(abs, ROOT, false);
    if (attrs.owner !== undefined) node.owner = attrs.owner;
    if (attrs.group !== undefined) node.group = attrs.group;
    if (attrs.mode !== undefined) node.mode = attrs.mode & 0o7777;
    if (attrs.mtime !== undefined) node.mtime = attrs.mtime.getTime();
  }

  /** Chemins de tout le sous-arbre de `abs` (lui compris), dossiers avant leur contenu, liens non suivis. */
  tree(abs: string): string[] {
    const out: string[] = [];
    const stack: { node: VNode; path: string }[] = [{ node: this.walk(abs, ROOT, false).node, path: abs }];
    while (stack.length > 0) {
      const { node, path } = stack.pop()!;
      out.push(path);
      if (node.kind !== "dir") continue;
      const names = [...node.children.keys()].sort();
      for (let i = names.length - 1; i >= 0; i--) stack.push({ node: node.children.get(names[i])!, path: join(path, names[i]) });
    }
    return out;
  }

  /** Chemin actuel du nœud d'inode `ino` (parcours de toute la machine), ou `null` s'il n'existe plus. */
  pathOfIno(ino: number): string | null {
    const stack: { node: VNode; path: string }[] = [{ node: this.root, path: "/" }];
    while (stack.length > 0) {
      const { node, path } = stack.pop()!;
      if (node.ino === ino) return path;
      if (node.kind === "dir") for (const [name, child] of node.children) stack.push({ node: child, path: join(path, name) });
    }
    return null;
  }

  /** Composants de chemin parcourus jusqu'ici (un chemin profond coûte à chaque accès). */
  walkSteps(): number {
    return this.steps;
  }

  /** Nombre de nœuds de la machine (borné par `MAX_NODES`). */
  nodeCount(): number {
    return this.nodes;
  }
}
