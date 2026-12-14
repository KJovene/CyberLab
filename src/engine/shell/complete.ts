import { isShellBuiltin, KEYWORD_TOPICS } from "../commands/help";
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

/** Options à valeur des lanceurs de commande (`sudo -u nom`, `xargs -n 1`). */
const LAUNCHER_VALUED: Record<string, Set<string>> = {
  sudo: new Set(["-u", "-g", "-p", "-C", "-D", "-h", "-r", "-t", "-T", "-U"]),
  xargs: new Set(["-n", "-I", "-d", "-L", "-P", "-s", "-a", "-E"]),
};

/** Indice du premier mot après les options de `words[k]` (lanceur) : la commande lancée. */
function skipOptions(words: string[], k: number, valued: Set<string>): number {
  while (k < words.length && words[k].startsWith("-") && words[k] !== "-") {
    if (words[k] === "--") return k + 1;
    k += valued.has(words[k]) ? 2 : 1;
  }
  return k;
}

/**
 * Commande qui recevra le dernier mot, lanceurs sautés (`sudo -u nom`, `xargs -n 1`, `find … -exec`),
 * et nombre de ses arguments avant ce mot. Sans `name`, le dernier mot est un nom de commande à lancer.
 */
function commandOf(line: string): { name?: string; args: number } {
  const words = segmentWords(line).slice(0, -1);
  let start = 0;
  for (;;) {
    const w = words[start];
    if (w === "sudo" || w === "xargs") start = skipOptions(words, start + 1, LAUNCHER_VALUED[w]);
    else if (w === "find") {
      let exec = -1;
      for (let k = start + 1; k < words.length; k++) if (/^-(exec|execdir|ok|okdir)$/.test(words[k])) exec = k;
      if (exec === -1) break;
      start = exec + 1;
    } else break;
    if (start >= words.length) return { args: 0 };
  }
  return { name: words[start], args: words.length - start - 1 };
}

/** Commandes dont le premier argument est un nom de commande (`man nm`, `which cu`, `type ec`). */
const TAKES_COMMAND = new Set(["man", "which", "type"]);

/** Options longues prises en charge par `name` (`grep --inc` → `--include=`) ; `--help` en premier argument. */
function optionCandidates(session: ShellSession, name: string | undefined, args: number, word: string): string[] {
  const cmd = name === undefined ? undefined : session.registry.get(name);
  if (!cmd) return [];
  const options = longOptions(cmd.manual);
  // `--help` n'est honoré qu'en premier argument : proposé seulement là.
  if (args === 0 && !NO_HELP_OPTION.has(cmd.name)) options.push("--help");
  return options.filter((o) => o.startsWith(word));
}

/** Sujets de `help` : commandes internes du shell et mots-clés. */
function helpCandidates(session: ShellSession, word: string): string[] {
  return commandCandidates(session, word).filter((n) => isShellBuiltin(session.registry, n));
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
  const launched = isCommand ? { args: 0 } : commandOf(line);

  let candidates: string[];
  const variable = /^\$(\{?)([A-Za-z_][A-Za-z0-9_]*)?$/.exec(word);
  if (variable) {
    // `$NOM` / `${NOM` : variables du shell courant.
    const [, brace, prefix = ""] = variable;
    candidates = [...session.env.keys()].filter((n) => n.startsWith(prefix)).map((n) => (brace ? `\${${n}}` : `$${n}`));
  } else if (isCommand) {
    candidates = commandCandidates(session, word);
  } else if (launched.name === undefined && !word.includes("/")) {
    // `sudo syst`, `xargs -n 1 pi`, `find . -exec gre` : la commande lancée.
    candidates = commandCandidates(session, word);
  } else if (launched.args === 0 && launched.name === "help") {
    candidates = helpCandidates(session, word);
  } else if (launched.args === 0 && TAKES_COMMAND.has(launched.name ?? "") && !word.includes("/")) {
    candidates = commandCandidates(session, word);
  } else if (word.startsWith("--")) {
    candidates = optionCandidates(session, launched.name, launched.args, word);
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
