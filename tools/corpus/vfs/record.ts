/**
 * Suites d'opérations sur un disque, jouées en appelant directement le `Vfs` du moteur TypeScript. Le résultat ou
 * l'erreur de chaque opération et l'arbre final sont enregistrés dans `backend/corpus/etape-2-fichiers/`.
 */
import type { Cred } from "@/engine/world/perm";
import { Vfs, VfsError, type NodeInfo, type VfsErrorCode } from "@/engine/world/vfs";
import { shortList, shortOutput, type ShortList } from "../compact";

/** Texte, ou texte démesuré écrit en court : `prefix`, puis `times` fois `repeat`. */
export type TextSpec = string | { prefix: string; repeat: string; times: number };

/** Droits en octal, comme pour `chmod` : `"644"`. */
type Mode = string;

type Arguments = {
  write: { path: TextSpec; content: TextSpec; append?: boolean; mode?: Mode };
  mkdir: { path: TextSpec; mode?: Mode };
  mkdirp: { path: TextSpec; mode?: Mode; parentMode?: Mode };
  touch: { path: TextSpec; mode?: Mode };
  remove: { path: TextSpec };
  rmdir: { path: TextSpec };
  rename: { from: TextSpec; to: TextSpec };
  symlink: { target: TextSpec; path: TextSpec };
  chmod: { path: TextSpec; mode: Mode };
  chown: { path: TextSpec; owner: number | null; group: number | null; follow?: boolean };
  utime: { path: TextSpec; mtimeMs: number };
  read: { path: TextSpec };
  list: { path: TextSpec };
  stat: { path: TextSpec };
  lstat: { path: TextSpec };
  realpath: { path: TextSpec };
  pathOfIno: { ino: number };
  usage: Record<string, never>;
  nodeCount: Record<string, never>;
  /** Composants de chemin parcourus par l'opération précédente. */
  walkSteps: Record<string, never>;
};
export type OperationName = keyof Arguments;
export type OperationCall = { [N in OperationName]: { name: N; arguments: Arguments[N]; who: UserName } }[OperationName];

export type FileSuite = {
  /** Nom du fichier JSON, sans extension. */
  name: string;
  /** Ce que la suite couvre (non enregistré). */
  covers: string;
  operations: OperationCall[];
};

const USERS = {
  root: { uid: 0, gid: 0, groups: [0] },
  recrue: { uid: 1000, gid: 1000, groups: [1000, 27] },
  admin: { uid: 1001, gid: 1001, groups: [1001, 4, 1004] },
  stagiaire: { uid: 1002, gid: 1002, groups: [1002, 1004] },
} satisfies Record<string, Omit<Cred, "user">>;
export type UserName = keyof typeof USERS;

type RecordedOperation = { name: OperationName; arguments: object; who: UserName; atMs: number } & ({ result: unknown } | { error: VfsErrorCode });

type TreeNode = {
  path: string;
  kind: NodeInfo["kind"];
  ino: number;
  owner: number;
  group: number;
  mode: Mode;
  mtimeMs: number;
  size: number;
  target?: string;
};

export type FileSuiteFile = {
  version: 1;
  name: string;
  startedAtMs: number;
  users: typeof USERS;
  operations: RecordedOperation[];
  tree: TreeNode[] | ShortList<TreeNode>;
};

/** 8 décembre 2026, 13:32:00 UTC. */
export const DISK_STARTED_AT_MS = 1796736720000;
const STEP_MS = 1000;

export const textOf = (spec: TextSpec): string => (typeof spec === "string" ? spec : spec.prefix + spec.repeat.repeat(spec.times));
const octal = (mode: number): Mode => mode.toString(8);
const modeOf = (mode: Mode | undefined) => (mode === undefined ? undefined : parseInt(mode, 8));

const nodeOf = ({ kind, ino, owner, group, mode, mtime, size, target }: NodeInfo) => ({
  kind,
  ino,
  owner,
  group,
  mode: octal(mode),
  mtimeMs: mtime.getTime(),
  size,
  ...(target === undefined ? {} : { target }),
});

const infoOf = (info: NodeInfo) => ({ ...nodeOf(info), links: info.nlink, ...(info.device ? { device: info.device } : {}) });

/**
 * Applique l'opération ; son résultat, `null` si elle n'en a pas. Lève `VfsError` si elle est refusée.
 * `lastSteps` : composants parcourus par la précédente.
 */
function apply(vfs: Vfs, call: OperationCall, lastSteps: number): unknown {
  const cred: Cred = { user: call.who, ...USERS[call.who] };
  switch (call.name) {
    case "write": {
      const { path, content, append, mode } = call.arguments;
      vfs.write(textOf(path), textOf(content), { append, cred, mode: modeOf(mode) });
      return null;
    }
    case "mkdir":
      vfs.mkdir(textOf(call.arguments.path), { cred, mode: modeOf(call.arguments.mode) });
      return null;
    case "mkdirp": {
      const { path, mode, parentMode } = call.arguments;
      vfs.mkdirp(textOf(path), { cred, mode: modeOf(mode), parentMode: modeOf(parentMode) });
      return null;
    }
    case "touch":
      return vfs.touch(textOf(call.arguments.path), { cred, mode: modeOf(call.arguments.mode) });
    case "remove":
      vfs.remove(textOf(call.arguments.path), cred);
      return null;
    case "rmdir":
      vfs.rmdir(textOf(call.arguments.path), cred);
      return null;
    case "rename":
      vfs.rename(textOf(call.arguments.from), textOf(call.arguments.to), cred);
      return null;
    case "symlink":
      vfs.symlink(textOf(call.arguments.target), textOf(call.arguments.path), cred);
      return null;
    case "chmod":
      vfs.chmod(textOf(call.arguments.path), modeOf(call.arguments.mode)!, cred);
      return null;
    case "chown": {
      const { path, owner, group, follow } = call.arguments;
      vfs.chown(textOf(path), owner, group, cred, follow);
      return null;
    }
    case "utime":
      vfs.utime(textOf(call.arguments.path), new Date(call.arguments.mtimeMs), cred);
      return null;
    case "read":
      return vfs.read(textOf(call.arguments.path), cred);
    case "list":
      return vfs.list(textOf(call.arguments.path), cred);
    case "stat":
    case "lstat":
      return infoOf(vfs.inspect(textOf(call.arguments.path), { cred, follow: call.name === "stat" }));
    case "realpath":
      return vfs.realpath(textOf(call.arguments.path), cred);
    case "pathOfIno":
      return vfs.pathOfIno(call.arguments.ino);
    case "usage":
      return vfs.usage();
    case "nodeCount":
      return vfs.nodeCount();
    case "walkSteps":
      return lastSteps;
  }
}

/** Joue une suite sur un disque neuf (`/tmp`, `/dev/null`), avec une seconde entre deux opérations. */
export function recordFileSuite(suite: Pick<FileSuite, "name" | "operations">, startedAtMs = DISK_STARTED_AT_MS): FileSuiteFile {
  let atMs = startedAtMs;
  const vfs = Vfs.fromRecord({});
  vfs.useClock(() => new Date(atMs));
  let lastSteps = 0;
  const operations = suite.operations.map((call): RecordedOperation => {
    atMs += STEP_MS;
    const recorded = { name: call.name, arguments: call.arguments, who: call.who, atMs };
    const steps = vfs.walkSteps();
    try {
      return { ...recorded, result: shortOutput(apply(vfs, call, lastSteps)) };
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      return { ...recorded, error: e.code };
    } finally {
      lastSteps = vfs.walkSteps() - steps;
    }
  });
  const tree = vfs.tree("/").map((path) => ({ path, ...nodeOf(vfs.lstat(path)!) }));
  return { version: 1, name: suite.name, startedAtMs, users: USERS, operations, tree: shortList(tree) };
}

/** JSON avec une opération et un nœud par ligne. */
export function serializeFileSuite(file: FileSuiteFile): string {
  const lines = (items: readonly unknown[]) => `[\n${items.map((item) => `    ${JSON.stringify(item)}`).join(",\n")}\n  ]`;
  const fields = Object.entries(file).map(([name, value]) => {
    const isList = Array.isArray(value) && value.length > 0;
    return `  ${JSON.stringify(name)}: ${isList ? lines(value) : JSON.stringify(value)}`;
  });
  return `{\n${fields.join(",\n")}\n}\n`;
}
