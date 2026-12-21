/** Suites d'opérations de fichiers tirées au sort (`npm run corpus:fuzz -- --with fichiers`). */
import type { Random } from "../fuzz/random";
import type { OperationCall, OperationName, UserName } from "./record";

const USERS: readonly UserName[] = ["recrue", "recrue", "recrue", "root", "root", "admin", "stagiaire"];
/** Peu de noms : les opérations se croisent souvent sur les mêmes nœuds. */
const NAMES = ["a", "a", "b", "b", "c", "é", "d.txt", "tmp", ".", "..", "absent"];
const ROOTS = ["/tmp", "/tmp", "/tmp", "/", "/srv", "/dev/null", ""];
const MODES = ["644", "600", "755", "700", "777", "0", "555", "1777", "2775", "4755", "444", "111"];
const CONTENTS = ["", "x", "un\n", "é€\n", "plusieurs\nlignes\n", "🔑"];
const IDS = [null, 0, 1000, 1001, 1002, 1004, 27];
const TARGETS = ["a", "b", "../a", "/tmp/a", "/tmp", ".", "..", "/", "absent", "a/b", "/dev/null", "é"];

/** Le dernier composant n'est jamais « . » ni « .. » pour une opération qui crée ou retire : `DIVERGENCES.md`. */
function randomPath(random: Random, keepsLast = false): string {
  const names = random.list(0, 2, () => random.pick(NAMES));
  const last = names.at(-1);
  if (keepsLast && (last === undefined || last === "." || last === "..")) names.push(random.pick(["a", "b", "c"]));
  return [random.pick(ROOTS), ...names].join("/") || "/";
}

const NAMES_OF_OPERATIONS: readonly { weight: number; name: OperationName }[] = [
  { weight: 12, name: "write" },
  { weight: 10, name: "mkdir" },
  { weight: 5, name: "mkdirp" },
  { weight: 5, name: "touch" },
  { weight: 6, name: "remove" },
  { weight: 5, name: "rmdir" },
  { weight: 10, name: "rename" },
  { weight: 7, name: "symlink" },
  { weight: 8, name: "chmod" },
  { weight: 7, name: "chown" },
  { weight: 2, name: "utime" },
  { weight: 5, name: "read" },
  { weight: 4, name: "list" },
  { weight: 5, name: "stat" },
  { weight: 4, name: "lstat" },
  { weight: 3, name: "realpath" },
  { weight: 1, name: "pathOfIno" },
  { weight: 1, name: "usage" },
  { weight: 1, name: "nodeCount" },
];

/** De quoi réussir plus souvent : quelques dossiers où chacun peut écrire. */
const SETUP: readonly OperationCall[] = [
  { name: "mkdirp", arguments: { path: "/srv/a", mode: "777", parentMode: "777" }, who: "root" },
  { name: "mkdir", arguments: { path: "/tmp/a", mode: "775" }, who: "recrue" },
  { name: "write", arguments: { path: "/tmp/a/b", content: "départ\n", mode: "666" }, who: "recrue" },
];

export const randomOperations = (random: Random): OperationCall[] => [...SETUP, ...random.list(5, 40, () => randomOperation(random))];

function randomOperation(random: Random): OperationCall {
  const who = random.pick(USERS);
  const path = () => randomPath(random);
  const entry = () => randomPath(random, true);
  const mode = () => (random.oneIn(2) ? { mode: random.pick(MODES) } : {});
  const { name } = random.weighted(NAMES_OF_OPERATIONS);
  switch (name) {
    case "write":
      return { name, arguments: { path: entry(), content: random.pick(CONTENTS), ...(random.oneIn(3) ? { append: true } : {}), ...mode() }, who };
    case "mkdir":
    case "touch":
      return { name, arguments: { path: entry(), ...mode() }, who };
    case "mkdirp":
      return { name, arguments: { path: entry(), ...mode(), ...(random.oneIn(3) ? { parentMode: random.pick(MODES) } : {}) }, who };
    case "remove":
    case "rmdir":
      return { name, arguments: { path: entry() }, who };
    case "rename":
      return { name, arguments: { from: entry(), to: entry() }, who };
    case "symlink":
      return { name, arguments: { target: random.pick(TARGETS), path: entry() }, who };
    case "chmod":
      return { name, arguments: { path: path(), mode: random.pick(MODES) }, who };
    case "chown":
      return { name, arguments: { path: path(), owner: random.pick(IDS), group: random.pick(IDS), ...(random.oneIn(4) ? { follow: false } : {}) }, who };
    case "utime":
      return { name, arguments: { path: path(), mtimeMs: random.int(2 ** 31) * 1000 }, who };
    case "read":
    case "list":
    case "stat":
    case "lstat":
    case "realpath":
      return { name, arguments: { path: path() }, who };
    case "pathOfIno":
      return { name, arguments: { ino: 1 + random.int(20) }, who };
    case "usage":
    case "nodeCount":
    case "walkSteps":
      return { name, arguments: {}, who: "root" };
  }
}
