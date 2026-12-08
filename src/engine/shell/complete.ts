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
  const vfs = session.world.attacker.vfs;
  const dirAbs = vfs.resolve(session.cwd, dirPart === "" ? "." : dirPart, session.home);
  if (vfs.stat(dirAbs) !== "dir") return [];
  const out: string[] = [];
  for (const name of vfs.list(dirAbs)) {
    if (!name.startsWith(base)) continue;
    if (name.startsWith(".") && !base.startsWith(".")) continue;
    const child = dirAbs === "/" ? `/${name}` : `${dirAbs}/${name}`;
    out.push(dirPart + name + (vfs.stat(child) === "dir" ? "/" : ""));
  }
  return out;
}

export function complete(session: ShellSession, line: string): Completion {
  const lastSpace = line.lastIndexOf(" ");
  const before = line.slice(0, lastSpace + 1);
  const word = line.slice(lastSpace + 1);
  const isCommand = lastSpace === -1;

  let candidates: string[];
  let hostMatches = new Set<string>();
  if (isCommand) {
    candidates = session.registry.names().filter((n) => n.startsWith(word));
  } else {
    candidates = pathCandidates(session, word);
    if (word !== "") {
      const hosts = knownHosts(session).filter((h) => h.startsWith(word));
      hostMatches = new Set(hosts);
      candidates = candidates.concat(hosts);
    }
  }
  candidates = [...new Set(candidates)].sort();

  if (candidates.length === 0) return { replacement: line, suggestions: [] };
  if (candidates.length === 1) {
    const c = candidates[0];
    const noSpace = c.endsWith("/") || hostMatches.has(c);
    return { replacement: before + c + (noSpace ? "" : " "), suggestions: [] };
  }
  return { replacement: before + commonPrefix(candidates), suggestions: candidates };
}
