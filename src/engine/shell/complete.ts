import { KEYWORD_TOPICS } from "../commands/help";
import { longOptions } from "../commands/manpage";
import { NO_HELP_OPTION } from "../commands/registry";
import { VfsError } from "../world/vfs";
import type { ShellSession } from "./session";

export interface Completion {
  replacement: string;
  suggestions: string[];
}

function commonPrefix(items: string[]): string {
  let p = items[0] ?? "";
  for (const s of items) {
    while (!s.startsWith(p)) p = p.slice(0, -1);
  }
  return p;
}

function knownHosts(session: ShellSession): string[] {
  const ips = new Set<string>();
  for (const e of session.events.all()) {
    if (e.type === "host_discovered" || e.type === "port_discovered") ips.add(e.host);
  }
  const out = new Set<string>();
  for (const ip of ips) {
    out.add(ip);
    const h = session.world.hosts.find((x) => x.ip === ip);
    if (h) out.add(h.hostname);
  }
  return [...out];
}

function pathCandidates(session: ShellSession, word: string): string[] {
  const slash = word.lastIndexOf("/");
  const dirPart = slash >= 0 ? word.slice(0, slash + 1) : "";
  const base = word.slice(slash + 1);
  const vfs = session.currentHost.vfs;
  const cred = session.cred;
  const dirAbs = vfs.resolve(session.cwd, dirPart === "" ? "." : dirPart, session.home);
  let names: string[];
  try {
    names = vfs.list(dirAbs, cred);
  } catch (e) {
    // Dossier absent, illisible ou intraversable : rien à proposer, comme bash.
    if (e instanceof VfsError) return [];
    throw e;
  }
  const out: string[] = [];
  for (const name of names) {
    if (!name.startsWith(base)) continue;
    if (name.startsWith(".") && !base.startsWith(".")) continue;
    const child = dirAbs === "/" ? `/${name}` : `${dirAbs}/${name}`;
    out.push(dirPart + name + (vfs.kind(child, cred) === "dir" ? "/" : ""));
  }
  return out;
}

/** Dernier indice d'un des caractères de `chars` dans `line` (-1 si aucun). */
function lastIndexOfAny(line: string, chars: string): number {
  return Math.max(...[...chars].map((c) => line.lastIndexOf(c)));
}

/** Mots de la commande en cours (depuis le dernier `|`, `;`, `&&` ou `||`), le dernier compris. */
function segmentWords(line: string): string[] {
  return line.slice(lastIndexOfAny(line, "|;&") + 1).trimStart().split(/\s+/);
}

/** Vrai quand le dernier mot de `line` est un nom de commande (début de ligne, après `|`, `;`, `&&`, `||`). */
function atCommandPosition(line: string): boolean {
  return segmentWords(line).length === 1;
}

/** Commandes dont l'argument est lui-même un nom de commande (`sudo syst`, `man nm`, `which cu`). */
const TAKES_COMMAND = new Set(["sudo", "xargs", "man", "help", "which", "type"]);

/** Le dernier mot est le premier argument d'une commande qui attend un nom de commande. */
function atCommandArgument(line: string): boolean {
  const words = segmentWords(line);
  return words.length === 2 && TAKES_COMMAND.has(words[0]);
}

/** Commande qui recevra le dernier mot (`sudo grep --inc` : grep). */
function commandOf(line: string): string | undefined {
  const words = segmentWords(line).slice(0, -1);
  let k = 0;
  // `sudo [-u nom] commande` : options de sudo sautées.
  while (words[k] === "sudo") {
    k++;
    while (words[k]?.startsWith("-")) k += words[k] === "-u" ? 2 : 1;
  }
  return words[k];
}

/** Options longues prises en charge par la commande du dernier mot (`grep --inc` → `--include=`). */
function optionCandidates(session: ShellSession, line: string, word: string): string[] {
  const name = commandOf(line);
  const cmd = name === undefined ? undefined : session.registry.get(name);
  if (!cmd) return [];
  const options = longOptions(cmd.manual);
  if (!NO_HELP_OPTION.has(cmd.name)) options.push("--help");
  return options.filter((o) => o.startsWith(word));
}

/** Noms de commandes (et mots-clés qui ont une page, comme `for`). */
function commandCandidates(session: ShellSession, word: string): string[] {
  return [...session.registry.names(), ...KEYWORD_TOPICS.map((t) => t.name)].filter((n) => n.startsWith(word));
}

/**
 * Règle unique du suffixe ajouté après une complétion (Tab et puces de suggestion) :
 * rien après un dossier (« / ») ou un hôte (on continue souvent par un port ou un chemin), sinon une espace.
 */
export function completionSuffix(session: ShellSession, line: string, candidate: string): string {
  if (atCommandPosition(line)) return " ";
  // Option à valeur (`--include=`) : la valeur suit, collée.
  if (candidate.endsWith("/") || (candidate.startsWith("--") && candidate.endsWith("="))) return "";
  return knownHosts(session).includes(candidate) ? "" : " ";
}

function lastWordStart(line: string): number {
  return lastIndexOfAny(line, " |;&<>") + 1;
}

/** Remplace le dernier mot de `line` par `candidate` (+ suffixe) : ce que fait un clic sur une puce. */
export function applyCompletion(session: ShellSession, line: string, candidate: string): string {
  return line.slice(0, lastWordStart(line)) + candidate + completionSuffix(session, line, candidate);
}

export function complete(session: ShellSession, line: string): Completion {
  const start = lastWordStart(line);
  const before = line.slice(0, start);
  const word = line.slice(start);
  const isCommand = atCommandPosition(line);

  let candidates: string[];
  const variable = /^\$(\{?)([A-Za-z_][A-Za-z0-9_]*)?$/.exec(word);
  if (variable) {
    // `$NOM` / `${NOM` : variables du shell courant.
    const [, brace, prefix = ""] = variable;
    candidates = [...session.env.keys()].filter((n) => n.startsWith(prefix)).map((n) => (brace ? `\${${n}}` : `$${n}`));
  } else if (isCommand || (atCommandArgument(line) && !word.includes("/"))) {
    candidates = commandCandidates(session, word);
  } else if (word.startsWith("--")) {
    candidates = optionCandidates(session, line, word);
  } else {
    candidates = pathCandidates(session, word);
    if (word !== "") {
      candidates = candidates.concat(knownHosts(session).filter((h) => h.startsWith(word)));
    }
  }
  candidates = [...new Set(candidates)].sort();

  if (candidates.length === 0) return { replacement: line, suggestions: [] };
  if (candidates.length === 1) {
    return { replacement: applyCompletion(session, line, candidates[0]), suggestions: [] };
  }
  return { replacement: before + commonPrefix(candidates), suggestions: candidates };
}
