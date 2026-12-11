import type { Host, World } from "./types";

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isIpv4(s: string): boolean {
  const m = IPV4.exec(s);
  return m !== null && m.slice(1).every((o) => Number(o) <= 255);
}

/** Adresse de bouclage : `localhost`, `127.x.y.z` (la machine elle-même). */
export function isLoopback(target: string): boolean {
  const t = target.toLowerCase();
  return t === "localhost" || t === "localhost.localdomain" || (isIpv4(t) && t.startsWith("127."));
}

/**
 * Résout une IP ou un nom d'hôte sur `world.hosts`. Avec `from` (la machine qui se connecte), une adresse
 * de bouclage désigne `from` elle-même, comme sur un vrai système.
 */
export function resolveHost(world: World, target: string, from?: Host): Host | undefined {
  if (from !== undefined && isLoopback(target)) return from;
  const t = target.toLowerCase();
  return world.hosts.find((h) => h.ip === target || h.hostname.toLowerCase() === t);
}

function hashIp(ip: string): number {
  let h = 0;
  for (let i = 0; i < ip.length; i++) h = (h * 31 + ip.charCodeAt(i)) >>> 0;
  return h;
}

/** Latence déterministe en millisecondes, entre 0.2 et 1.5. */
export function latencyMs(ip: string): number {
  return 0.2 + (hashIp(ip) % 131) / 100;
}

/** Décalage déterministe (0 à 0.089 ms) pour faire varier les temps de ping. */
export function jitterMs(ip: string, seq: number): number {
  return ((hashIp(ip) + seq * 37) % 90) / 1000;
}

/**
 * Analyse une liste de ports : "22", "22,80", "20-25", "-" (1-65535).
 * Retourne une liste triée sans doublon, ou null si invalide.
 */
export function parsePortSpec(spec: string): number[] | null {
  if (spec === "") return null;
  const set = new Set<number>();
  for (const part of spec.split(",")) {
    const m = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!m || part === "") return null;
    const [, a, dash, b] = m;
    if (dash === "") {
      const n = Number(a);
      if (a === "" || n < 1 || n > 65535) return null;
      set.add(n);
    } else {
      const lo = a === "" ? 1 : Number(a);
      const hi = b === "" ? 65535 : Number(b);
      if (lo < 1 || hi > 65535 || lo > hi) return null;
      for (let p = lo; p <= hi; p++) set.add(p);
    }
  }
  return [...set].sort((x, y) => x - y);
}

/** Même syntaxe que `parsePortSpec`, mais en intervalles fusionnés (coût indépendant de la taille de la plage). */
export function parsePortRanges(spec: string): { ranges: [number, number][]; count: number } | null {
  if (spec === "") return null;
  const raw: [number, number][] = [];
  for (const part of spec.split(",")) {
    const m = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!m || part === "") return null;
    const [, a, dash, b] = m;
    if (dash === "") {
      const n = Number(a);
      if (a === "" || n < 1 || n > 65535) return null;
      raw.push([n, n]);
    } else {
      const lo = a === "" ? 1 : Number(a);
      const hi = b === "" ? 65535 : Number(b);
      if (lo < 1 || hi > 65535 || lo > hi) return null;
      raw.push([lo, hi]);
    }
  }
  raw.sort((x, y) => x[0] - y[0]);
  const ranges: [number, number][] = [];
  for (const [lo, hi] of raw) {
    const last = ranges[ranges.length - 1];
    if (last && lo <= last[1] + 1) last[1] = Math.max(last[1], hi);
    else ranges.push([lo, hi]);
  }
  return { ranges, count: ranges.reduce((n, [lo, hi]) => n + hi - lo + 1, 0) };
}

const COMMON_SERVICES: Record<number, string> = {
  21: "ftp",
  22: "ssh",
  25: "smtp",
  80: "http",
  443: "https",
  3306: "mysql",
  8080: "http-proxy",
};

export function commonServiceName(port: number): string {
  return COMMON_SERVICES[port] ?? "unknown";
}
