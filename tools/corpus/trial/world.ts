/**
 * Monde d'essai de l'étape 2, décrit une seule fois en données (`backend/corpus/monde-essai.json`, lu aussi par
 * le moteur Rust) et construit ici pour le moteur TypeScript. Le sens de chaque champ : `backend/corpus/README.md`.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Account, FileWatch, Host, Proc, World } from "@/engine/world/types";
import { Vfs } from "@/engine/world/vfs";
import { buildService, type ServiceSpec } from "./services";

/** Test d'un fichier surveillé. */
export type FileTestSpec = { contains: string } | { equals: string } | { differs: string };

/** Événement attendu : le journal en contient un qui a au moins ces champs, avec ces valeurs. */
export type EventSpec = { type: string; [field: string]: string | number | boolean };

/** Texte tel quel, ou lignes terminées chacune par un retour à la ligne. */
type TextSpec = string | string[];

type NodeAttributes = { owner?: number; group?: number; mode?: string; modifiedSecondsAgo?: number };

type ProcessSpec = Omit<Proc, "startedAt"> & { startedSecondsAgo: number };

type TrialHost = {
  ip: string;
  hostname: string;
  os: string;
  up: boolean;
  accounts: Account[];
  directories: string[];
  files: Record<string, TextSpec>;
  links: Record<string, string>;
  attributes: Record<string, NodeAttributes>;
  processes: ProcessSpec[];
  cron: Record<string, TextSpec>;
  watches: { path: string; check: string; test: FileTestSpec; absent?: boolean; script?: string }[];
  services: ServiceSpec[];
};

export type TrialSpec = {
  mission: {
    id: string;
    flag: string;
    xp: number;
    objectives: { id: string; label: string; hints: [string, string, string]; done: EventSpec }[];
    paths: { id: string; label: string; category: string; achieved: EventSpec }[];
  };
  /** La première machine est celle du joueur. */
  hosts: TrialHost[];
};

const FILE = fileURLToPath(new URL("../../../backend/corpus/monde-essai.json", import.meta.url));

export const TRIAL: TrialSpec = JSON.parse(readFileSync(FILE, "utf8"));

export const textOf = (text: TextSpec): string => (typeof text === "string" ? text : text.map((line) => `${line}\n`).join(""));

const texts = (files: Record<string, TextSpec>) => Object.fromEntries(Object.entries(files).map(([name, text]) => [name, textOf(text)]));

export function fileTest(spec: FileTestSpec): FileWatch["test"] {
  if ("contains" in spec) return (content) => content.includes(spec.contains);
  if ("equals" in spec) return (content) => content === spec.equals;
  return (content) => content !== spec.differs;
}

function buildHost(spec: TrialHost, startedAtMs: number): Host {
  const ago = (seconds: number) => new Date(startedAtMs - seconds * 1000);
  const vfs = Vfs.fromRecord(texts(spec.files), spec.directories);
  for (const [path, target] of Object.entries(spec.links)) vfs.symlink(target, path);
  for (const [path, { owner, group, mode, modifiedSecondsAgo }] of Object.entries(spec.attributes)) {
    vfs.setAttrs(path, {
      owner,
      group,
      ...(mode === undefined ? {} : { mode: parseInt(mode, 8) }),
      ...(modifiedSecondsAgo === undefined ? {} : { mtime: ago(modifiedSecondsAgo) }),
    });
  }
  const { ip, hostname, os, up } = spec;
  return {
    ip,
    hostname,
    os,
    up,
    vfs,
    accounts: spec.accounts.map((account) => ({ ...account })),
    processes: spec.processes.map(({ startedSecondsAgo, ...process }) => ({ ...process, startedAt: ago(startedSecondsAgo) })),
    cron: texts(spec.cron),
    watches: spec.watches.map((watch) => ({ ...watch, test: fileTest(watch.test) })),
    services: spec.services.map(buildService),
  };
}

export function createTrialWorld(clock: () => Date): World {
  const hosts = TRIAL.hosts.map((host) => buildHost(host, clock().getTime()));
  return { hosts, attacker: hosts[0], clock };
}
