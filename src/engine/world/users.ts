import { ROOT, type Cred } from "./perm";
import { readText } from "./readText";
import type { Account, Host, World } from "./types";
import { VfsError } from "./vfs";

/**
 * Comptes et groupes d'une machine, comme sur Linux : `/etc/passwd`, `/etc/group` et `/etc/shadow`,
 * générés une fois (préparation du monde) depuis les comptes de l'hôte (`Host.accounts`), puis relus à
 * chaque besoin (noms affichés par `ls -l`, identité de `su`, `sudo`, `id`). Les mots de passe restent
 * ceux des comptes (mêmes règles que sshd) ; `/etc/shadow` n'en garde qu'une empreinte factice.
 * `/etc/sudoers` (règles de `sudo`) est créé avec le contenu de Debian s'il n'existe pas.
 */

export const PASSWD_PATH = "/etc/passwd";
export const GROUP_PATH = "/etc/group";
export const SHADOW_PATH = "/etc/shadow";
export const SUDOERS_PATH = "/etc/sudoers";

/** Compte du joueur sur sa machine (membre de `sudo`). */
export const PLAYER = "recrue";
export const PLAYER_PASSWORD = "recrue";

export interface PasswdEntry {
  name: string;
  uid: number;
  gid: number;
  gecos: string;
  home: string;
  shell: string;
}

export interface GroupEntry {
  name: string;
  gid: number;
  members: string[];
}

export interface UserDb {
  users: PasswdEntry[];
  groups: GroupEntry[];
}

const NOLOGIN = "/usr/sbin/nologin";

const SYSTEM_USERS: PasswdEntry[] = [
  { name: "root", uid: 0, gid: 0, gecos: "root", home: "/root", shell: "/bin/bash" },
  { name: "daemon", uid: 1, gid: 1, gecos: "daemon", home: "/usr/sbin", shell: NOLOGIN },
  { name: "bin", uid: 2, gid: 2, gecos: "bin", home: "/bin", shell: NOLOGIN },
  { name: "sys", uid: 3, gid: 3, gecos: "sys", home: "/dev", shell: NOLOGIN },
  { name: "www-data", uid: 33, gid: 33, gecos: "www-data", home: "/var/www", shell: NOLOGIN },
  { name: "nobody", uid: 65534, gid: 65534, gecos: "nobody", home: "/nonexistent", shell: NOLOGIN },
];

const SYSTEM_GROUPS: [string, number][] = [
  ["root", 0],
  ["daemon", 1],
  ["bin", 2],
  ["sys", 3],
  ["adm", 4],
  ["tty", 5],
  ["disk", 6],
  ["sudo", 27],
  ["www-data", 33],
  ["shadow", 42],
  ["users", 100],
  ["crontab", 101],
  ["nogroup", 65534],
];

export const SHADOW_GID = 42;

/** `/etc/sudoers` de Debian. */
export const DEFAULT_SUDOERS = `#
# This file MUST be edited with the 'visudo' command as root.
#
# Please consider adding local content in /etc/sudoers.d/ instead of
# directly modifying this file.
#
# See the man page for details on how to write a sudoers file.
#
Defaults	env_reset
Defaults	mail_badpass
Defaults	secure_path="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
Defaults	use_pty

# Host alias specification

# User alias specification

# Cmnd alias specification

# User privilege specification
root	ALL=(ALL:ALL) ALL

# Allow members of group sudo to execute any command
%sudo	ALL=(ALL:ALL) ALL

# See sudoers(5) for more information on "@include" directives:

@includedir /etc/sudoers.d
`;

/** Dossier personnel d'un compte (`/root` pour root, `/home/<user>` sinon). */
export function homeOf(account: Account): string {
  return account.home ?? (account.user === "root" ? "/root" : `/home/${account.user}`);
}

// ———————————————————————————————————————— lecture

function parsePasswd(text: string): PasswdEntry[] {
  const out: PasswdEntry[] = [];
  for (const line of text.split("\n")) {
    const f = line.split(":");
    if (f.length < 7 || !/^\d+$/.test(f[2]) || !/^\d+$/.test(f[3])) continue;
    out.push({ name: f[0], uid: Number(f[2]), gid: Number(f[3]), gecos: f[4], home: f[5], shell: f[6] });
  }
  return out;
}

function parseGroup(text: string): GroupEntry[] {
  const out: GroupEntry[] = [];
  for (const line of text.split("\n")) {
    const f = line.split(":");
    if (f.length < 4 || !/^\d+$/.test(f[2])) continue;
    out.push({ name: f[0], gid: Number(f[2]), members: f[3] === "" ? [] : f[3].split(",") });
  }
  return out;
}

const cache = new WeakMap<Host, { passwd: string | null; group: string | null; db: UserDb }>();

/** Comptes et groupes lus dans `/etc/passwd` et `/etc/group` (relus quand ils changent). */
export function userDb(host: Host): UserDb {
  const passwd = readText(host, PASSWD_PATH);
  const group = readText(host, GROUP_PATH);
  const hit = cache.get(host);
  if (hit && hit.passwd === passwd && hit.group === group) return hit.db;
  const db = { users: parsePasswd(passwd ?? ""), groups: parseGroup(group ?? "") };
  cache.set(host, { passwd, group, db });
  return db;
}

export function findUser(host: Host, name: string): PasswdEntry | undefined {
  return userDb(host).users.find((u) => u.name === name);
}

export function findGroup(host: Host, name: string): GroupEntry | undefined {
  return userDb(host).groups.find((g) => g.name === name);
}

/** Nom d'un uid (ou le nombre s'il n'a pas de nom, comme `ls -l`). */
export function userName(host: Host, uid: number): string {
  return userDb(host).users.find((u) => u.uid === uid)?.name ?? String(uid);
}

export function groupName(host: Host, gid: number): string {
  return userDb(host).groups.find((g) => g.gid === gid)?.name ?? String(gid);
}

/** Groupes d'un utilisateur : le principal, puis ceux de `/etc/group` dont il est membre (ordre du fichier). */
export function groupsOf(host: Host, user: PasswdEntry): number[] {
  const out = [user.gid];
  for (const g of userDb(host).groups) if (g.members.includes(user.name) && !out.includes(g.gid)) out.push(g.gid);
  return out;
}

/** Identité d'un utilisateur de la machine, ou `null` s'il n'existe pas. */
export function credFor(host: Host, name: string): Cred | null {
  if (name === "root") {
    const root = findUser(host, "root");
    return root ? { uid: root.uid, gid: root.gid, groups: groupsOf(host, root), user: "root" } : { ...ROOT };
  }
  const u = findUser(host, name);
  return u ? { uid: u.uid, gid: u.gid, groups: groupsOf(host, u), user: u.name } : null;
}

// ———————————————————————————————————————— génération

/** Empreinte factice au format yescrypt (`$y$…`) : déterministe, sans valeur cryptographique. */
function fakeHash(user: string, password: string): string {
  const alphabet = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const chars = (seed: string, n: number) => {
    let h = 0x811c9dc5;
    let out = "";
    for (let i = 0; i < n; i++) {
      for (const c of `${seed}:${i}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
      out += alphabet[h % 64];
    }
    return out;
  };
  return `$y$j9T$${chars(`sel:${user}`, 22)}$${chars(`${user}:${password}`, 43)}`;
}

/** Jour du dernier changement de mot de passe (jours depuis 1970) : fixe, le monde ne dépend d'aucune date. */
const LAST_CHANGE = 20432;

function generate(host: Host): { passwd: string; group: string; shadow: string } {
  const users = SYSTEM_USERS.map((u) => ({ ...u }));
  const groups: GroupEntry[] = SYSTEM_GROUPS.map(([name, gid]) => ({ name, gid, members: [] }));
  const shadow = new Map<string, string>(users.map((u) => [u.name, "*"]));
  const usedUid = new Set(users.map((u) => u.uid));
  const usedGid = new Set(groups.map((g) => g.gid));
  // Numéros imposés réservés d'abord : les autres comptes prennent les numéros libres suivants.
  for (const a of host.accounts) {
    if (a.uid !== undefined) usedUid.add(a.uid);
    if (a.gid !== undefined) usedGid.add(a.gid);
  }
  let nextUid = 1000;
  const freeUid = () => {
    while (usedUid.has(nextUid) || usedGid.has(nextUid)) nextUid++;
    return nextUid;
  };
  for (const a of host.accounts) {
    const hash = a.password === "" ? "!" : fakeHash(a.user, a.password);
    if (a.user === "root") {
      shadow.set("root", hash);
      continue;
    }
    if (users.some((u) => u.name === a.user)) continue;
    const uid = a.uid ?? freeUid();
    usedUid.add(uid);
    const gid = a.gid ?? uid;
    if (!groups.some((g) => g.gid === gid)) {
      groups.push({ name: a.user, gid, members: [] });
      usedGid.add(gid);
    }
    users.push({ name: a.user, uid, gid, gecos: `${a.user},,,`, home: homeOf(a), shell: a.shell ?? "/bin/bash" });
    shadow.set(a.user, hash);
  }
  // Groupes supplémentaires (créés au besoin, après les groupes personnels).
  for (const a of host.accounts) {
    for (const name of a.groups ?? []) {
      let g = groups.find((x) => x.name === name);
      if (!g) {
        const gid = freeUid();
        usedGid.add(gid);
        g = { name, gid, members: [] };
        groups.push(g);
      }
      if (!g.members.includes(a.user)) g.members.push(a.user);
    }
  }
  return {
    passwd: users.map((u) => `${u.name}:x:${u.uid}:${u.gid}:${u.gecos}:${u.home}:${u.shell}\n`).join(""),
    group: groups.map((g) => `${g.name}:x:${g.gid}:${g.members.join(",")}\n`).join(""),
    shadow: users.map((u) => `${u.name}:${shadow.get(u.name)}:${LAST_CHANGE}:0:99999:7:::\n`).join(""),
  };
}

const prepared = new WeakSet<Host>();

/**
 * Prépare une machine (une seule fois) : comptes du joueur sur sa machine, fichiers de comptes et
 * `/etc/sudoers` s'ils manquent, `/root` (0700), `/tmp` (1777), et dossiers personnels sous `/home` à
 * leur propriétaire (0750 ; `.ssh` en 0700, clés privées et `authorized_keys` en 0600).
 */
export function prepareHost(host: Host, opts: { player?: boolean } = {}): void {
  if (prepared.has(host)) return;
  prepared.add(host);
  const vfs = host.vfs;
  if (opts.player && !host.accounts.some((a) => a.user === PLAYER)) {
    host.accounts.push({ user: PLAYER, password: PLAYER_PASSWORD, uid: 1000, gid: 1000, groups: ["sudo"] });
  }
  vfs.mkdirp("/etc");
  const files = generate(host);
  const ensure = (path: string, content: string, mode: number, group = 0) => {
    if (vfs.lstat(path) !== null) return;
    vfs.write(path, content);
    vfs.setAttrs(path, { mode, group });
  };
  ensure(PASSWD_PATH, files.passwd, 0o644);
  ensure(GROUP_PATH, files.group, 0o644);
  ensure(SHADOW_PATH, files.shadow, 0o640, SHADOW_GID);
  ensure(SUDOERS_PATH, DEFAULT_SUDOERS, 0o440);
  if (vfs.lstat("/etc/sudoers.d") === null) {
    vfs.mkdirp("/etc/sudoers.d");
    vfs.setAttrs("/etc/sudoers.d", { mode: 0o750 });
  }
  if (vfs.lstat("/root") === null) vfs.mkdirp("/root");
  vfs.setAttrs("/root", { mode: 0o700 });
  if (vfs.kind("/tmp") === "dir") vfs.setAttrs("/tmp", { mode: 0o1777 });

  for (const a of host.accounts) {
    const home = homeOf(a);
    const cred = credFor(host, a.user);
    if (a.user === "root" || !cred || !home.startsWith("/home/") || vfs.lstat(home)?.kind !== "dir") continue;
    for (const path of vfs.tree(home)) vfs.setAttrs(path, { owner: cred.uid, group: cred.gid });
    vfs.setAttrs(home, { mode: 0o750 });
    const ssh = `${home}/.ssh`;
    if (vfs.lstat(ssh)?.kind !== "dir") continue;
    vfs.setAttrs(ssh, { mode: 0o700 });
    for (const path of vfs.tree(ssh)) {
      const name = path.slice(path.lastIndexOf("/") + 1);
      if (vfs.lstat(path)?.kind === "file" && (name === "authorized_keys" || (name.startsWith("id_") && !name.endsWith(".pub")))) {
        vfs.setAttrs(path, { mode: 0o600 });
      }
    }
  }
}

/**
 * Compte apparu après la préparation (ajouté par le monde, ou par un fichier de comptes modifié) : il
 * entre dans `/etc/passwd`, `/etc/group` et `/etc/shadow` à sa première connexion, comme après un
 * `useradd`, et reçoit son dossier personnel s'il appartient encore à root. `null` sans compte.
 */
export function ensureAccount(host: Host, user: string): Cred | null {
  const known = credFor(host, user);
  if (known) return known;
  const account = host.accounts.find((a) => a.user === user);
  if (!account) return null;
  const db = userDb(host);
  const used = new Set([...db.users.map((u) => u.uid), ...db.groups.map((g) => g.gid)]);
  let uid = account.uid ?? 1000;
  while (account.uid === undefined && used.has(uid)) uid++;
  const gid = account.gid ?? uid;
  const vfs = host.vfs;
  const append = (path: string, line: string) => {
    if (vfs.kind(path) === "file") vfs.write(path, line, { append: true });
  };
  append(PASSWD_PATH, `${user}:x:${uid}:${gid}:${user},,,:${homeOf(account)}:${account.shell ?? "/bin/bash"}\n`);
  if (!db.groups.some((g) => g.gid === gid)) append(GROUP_PATH, `${user}:x:${gid}:\n`);
  append(SHADOW_PATH, `${user}:${account.password === "" ? "!" : fakeHash(user, account.password)}:${LAST_CHANGE}:0:99999:7:::\n`);
  const cred = credFor(host, user);
  const home = homeOf(account);
  if (cred && home.startsWith("/home/") && vfs.lstat(home)?.kind === "dir" && vfs.lstat(home)?.owner === 0) {
    for (const path of vfs.tree(home)) vfs.setAttrs(path, { owner: cred.uid, group: cred.gid });
    vfs.setAttrs(home, { mode: 0o750 });
  }
  return cred;
}

/** Prépare toutes les machines d'un monde et branche leur système de fichiers sur l'horloge du monde. */
export function prepareWorld(world: World): void {
  const hosts = world.hosts.includes(world.attacker) ? world.hosts : [world.attacker, ...world.hosts];
  for (const h of hosts) {
    h.vfs.useClock(world.clock);
    prepareHost(h, { player: h === world.attacker });
  }
}

// ———————————————————————————————————————— sudoers

export interface SudoEntry {
  /** `(ALL : ALL)` tel qu'affiché par `sudo -l` ; `null` : root seulement (`(root)`). */
  runas: { users: string[]; groups: string[] } | null;
  nopasswd: boolean;
  /** `!commande` : interdit ce que d'autres entrées autorisent (la dernière entrée qui correspond l'emporte). */
  negated: boolean;
  /** Commande telle qu'écrite, sans `!` (`ALL`, `/usr/bin/cat`, `/usr/bin/cat /var/log/*`). */
  cmd: string;
}

export interface SudoRule {
  who: string[];
  hosts: string[];
  entries: SudoEntry[];
}

export interface Sudoers {
  /** Options `Defaults` (comme les affiche `sudo -l`). */
  defaults: string[];
  rules: SudoRule[];
  /**
   * Règles non simulées (alias, négation d'utilisateur ou d'hôte, plusieurs hôtes par règle…) : elles sont
   * écartées — jamais élargies — et sudo l'annonce (`fichier, ligne N : raison`).
   */
  ignored: string[];
  /**
   * Règles écartées qui pouvaient restreindre (`!commande`, alias de commandes, ligne illisible) : sudo est
   * refusé par prudence aux utilisateurs qu'elles pouvaient viser (`who` : `null` = tout le monde).
   */
  blocked: { who: string[] | null; reason: string }[];
}

const TAG = /^(NOPASSWD|PASSWD|NOEXEC|EXEC|SETENV|NOSETENV|LOG_INPUT|NOLOG_INPUT|LOG_OUTPUT|NOLOG_OUTPUT|MAIL|NOMAIL|FOLLOW|NOFOLLOW)\s*:\s*/;
/** Fichiers inclus au plus (profondeur d'inclusion), comme la limite de sudo. */
const MAX_INCLUDE_DEPTH = 8;

/** Découpe sur les virgules hors des guillemets et des parenthèses (`(alice, bob : ALL)`). */
function splitCommas(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  let depth = 0;
  for (const c of s) {
    if (c === '"') quoted = !quoted;
    if (!quoted && c === "(") depth++;
    if (!quoted && c === ")") depth = Math.max(0, depth - 1);
    if (c === "," && !quoted && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

/** Nom (utilisateur, groupe, hôte) non simulé : négation, alias (MAJUSCULES), netgroup, uid/gid numérique. */
function unsupportedName(name: string): string | null {
  const bare = name.startsWith("%") ? name.slice(1) : name;
  if (name.startsWith("!")) return `négation « ${name} »`;
  if (bare.startsWith("+") || bare.startsWith(":") || bare.startsWith("#")) return `nom « ${name} »`;
  if (bare !== "ALL" && /^[A-Z][A-Z0-9_]*$/.test(bare)) return `alias « ${name} »`;
  return null;
}

/** Lecture des fichiers inclus (`@include`, `@includedir`, ou leur forme ancienne en `#`). */
export interface SudoersReader {
  file(path: string): string | null;
  dir(path: string): string[];
}

/**
 * Règles de sudoers : `Defaults`, règles `utilisateurs hôtes = (runas) ÉTIQUETTES: commandes`, avec
 * `%groupe`, `ALL`, listes, `!commande` et fichiers inclus (avec `reader`). Les alias et les autres formes
 * non simulées écartent leur règle (`ignored`).
 */
export function parseSudoers(text: string, source = SUDOERS_PATH, reader: SudoersReader | null = null): Sudoers {
  const out: Sudoers = { defaults: [], rules: [], ignored: [], blocked: [] };
  parseInto(text, source, out, reader, 0);
  return out;
}

function parseInto(text: string, source: string, out: Sudoers, reader: SudoersReader | null, depth: number): void {
  const raw = text.split("\n");
  for (let n = 0; n < raw.length; n++) {
    const lineNo = n + 1;
    let line = raw[n];
    while (line.endsWith("\\") && n + 1 < raw.length) line = line.slice(0, -1) + " " + raw[++n];
    line = line.trim();
    const include = /^[#@]include(dir)?\s+(\S+)$/.exec(line);
    if (include) {
      if (!reader || depth >= MAX_INCLUDE_DEPTH) continue;
      const base = source.slice(0, source.lastIndexOf("/")) || "/";
      const path = include[2].startsWith("/") ? include[2] : `${base}/${include[2]}`;
      if (include[1]) {
        // Comme sudo : les noms qui finissent par « ~ » ou contiennent un point sont ignorés.
        for (const name of reader.dir(path).filter((x) => !x.endsWith("~") && !x.includes(".")).sort()) {
          const sub = `${path}/${name}`;
          const content = reader.file(sub);
          if (content !== null) parseInto(content, sub, out, reader, depth + 1);
        }
      } else {
        const content = reader.file(path);
        if (content !== null) parseInto(content, path, out, reader, depth + 1);
      }
      continue;
    }
    // `#1000 ALL=…` : règle pour un uid (pas un commentaire).
    const uidRule = /^#\d+\s/.test(line);
    if (!uidRule) line = line.replace(/#.*/, "").trim();
    if (line === "") continue;
    const where = (reason: string) => `${source}, ligne ${lineNo} : ${reason}`;
    const ignore = (reason: string) => out.ignored.push(where(reason));
    /**
     * Règle écartée. Si elle pouvait restreindre (commande niée, alias de commandes, ligne illisible), elle
     * bloque sudo pour ceux qu'elle visait : ne jamais laisser une autorisation plus large qu'écrite.
     */
    const drop = (reason: string, who: string[] | null, right: string | null) => {
      const items = right === null ? [] : splitCommas(right.replace(/\([^)]*\)/g, "")).map((x) => x.replace(/^(?:[A-Z_]+\s*:\s*)+/, "").trim());
      // `ALL` n'est pas un alias : une règle écartée qui n'accorde que `ALL` ne restreint rien.
      const restrictive = right === null || items.some((x) => x.includes("!") || (x !== "ALL" && /^[A-Z][A-Z0-9_]*$/.test(x)));
      if (!restrictive) return ignore(reason);
      const exact = who !== null && who.every((w) => unsupportedName(w) === null || /^#\d+$/.test(w));
      out.blocked.push({ who: exact ? who : null, reason: where(reason) });
    };
    if (/^Defaults\s/.test(line)) {
      for (const d of splitCommas(line.slice("Defaults".length))) {
        const m = /^(\S+?)\s*([+-]?=)\s*(.*)$/.exec(d);
        out.defaults.push(m ? `${m[1]}${m[2]}${m[3].replace(/^"(.*)"$/, "$1").replace(/:/g, "\\:")}` : d);
      }
      continue;
    }
    // Définitions d'alias : sans effet tant qu'aucune règle ne s'en sert (une règle qui s'en sert est écartée).
    if (/^(User|Runas|Host|Cmnd|Cmd)_Alias\s/.test(line)) continue;
    const scoped = /^Defaults[:@>!]\S*/.exec(line);
    if (scoped) {
      ignore(`« ${scoped[0]} » non simulé`);
      continue;
    }
    const eq = line.indexOf("=");
    if (eq === -1) {
      drop("syntaxe non reconnue", null, null);
      continue;
    }
    const left = line.slice(0, eq).replace(/\s*,\s*/g, ",").trim().split(/\s+/);
    const right = line.slice(eq + 1);
    if (left.length !== 2) {
      drop("syntaxe non reconnue", null, right);
      continue;
    }
    const [who, hosts] = left.map((x) => x.split(",").filter(Boolean));
    if (/:\s*[^\s=:,()]+\s*=/.test(right)) {
      drop("plusieurs hôtes dans une même règle", who, right);
      continue;
    }
    const entries: SudoEntry[] = [];
    let runas: SudoEntry["runas"] = null;
    let nopasswd = false;
    let problem: string | null = null;
    for (const name of [...who, ...hosts]) problem ??= unsupportedName(name);
    for (let item of splitCommas(right)) {
      if (item.startsWith("(")) {
        const end = item.indexOf(")");
        if (end === -1) {
          problem ??= "parenthèse non fermée";
          break;
        }
        const [users, groups] = item.slice(1, end).split(":").map((x) => x.trim());
        runas = { users: users === "" ? [] : users.split(/\s*,\s*/), groups: groups ? groups.split(/\s*,\s*/) : [] };
        for (const name of [...runas.users, ...runas.groups]) problem ??= unsupportedName(name);
        item = item.slice(end + 1).trim();
      }
      for (let t = TAG.exec(item); t; t = TAG.exec(item)) {
        if (t[1] === "NOPASSWD") nopasswd = true;
        if (t[1] === "PASSWD") nopasswd = false;
        item = item.slice(t[0].length);
      }
      item = item.trim();
      if (item === "") continue;
      const negated = item.startsWith("!");
      const cmd = negated ? item.slice(1).trim() : item;
      if (cmd !== "ALL" && !cmd.startsWith("/")) problem ??= `commande « ${item} » (alias ou chemin relatif)`;
      entries.push({ runas, nopasswd, negated, cmd });
    }
    if (problem) drop(problem, who, right);
    else out.rules.push({ who, hosts, entries });
  }
}

/** Règles de sudo de la machine, fichiers inclus compris (fichier absent : aucune règle). */
export function readSudoers(host: Host): Sudoers {
  const reader: SudoersReader = {
    file: (path) => (host.vfs.kind(path) === "file" ? readText(host, path) : null),
    dir: (path) => {
      try {
        return host.vfs.list(path);
      } catch (e) {
        if (e instanceof VfsError) return [];
        throw e;
      }
    },
  };
  return parseSudoers(readText(host, SUDOERS_PATH) ?? "", SUDOERS_PATH, reader);
}

/** Un nom de `who` désigne l'utilisateur (`nom`, `%groupe`, `#uid`, `ALL`). */
function whoMatches(host: Host, w: string, cred: Cred): boolean {
  if (w === "ALL" || w === cred.user) return true;
  if (/^#\d+$/.test(w)) return Number(w.slice(1)) === cred.uid;
  if (!w.startsWith("%")) return false;
  const g = findGroup(host, w.slice(1));
  return g !== undefined && (cred.groups.includes(g.gid) || cred.gid === g.gid);
}

/** Règles écartées par prudence qui pouvaient viser `cred` (sudo lui est alors refusé). */
export function blockersFor(host: Host, sudoers: Sudoers, cred: Cred): string[] {
  return sudoers.blocked.filter((b) => b.who === null || b.who.some((w) => whoMatches(host, w, cred))).map((b) => b.reason);
}

/** `who` d'une règle désigne l'utilisateur (`nom`, `%groupe`, `ALL`). */
export function ruleAppliesTo(host: Host, rule: SudoRule, cred: Cred): boolean {
  const hostOk = rule.hosts.some((h) => h === "ALL" || h === host.hostname || h === host.hostname.split(".")[0] || h === host.ip);
  if (!hostOk) return false;
  return rule.who.some((w) => whoMatches(host, w, cred));
}

/** Chemin d'une commande pour sudo : `/bin` et `/sbin` sont des liens vers `/usr/bin` et `/usr/sbin`. */
const normalizeBin = (p: string) => p.replace(/^\/bin\//, "/usr/bin/").replace(/^\/sbin\//, "/usr/sbin/");

/** Motif d'arguments de sudoers (`*` : n'importe quelle suite de caractères), en temps O(n·m) sans regex. */
function argsMatch(pattern: string, args: string): boolean {
  if (pattern === '""') return args === "";
  let p = 0;
  let s = 0;
  let star = -1;
  let mark = 0;
  while (s < args.length) {
    if (p < pattern.length && pattern[p] !== "*" && pattern[p] === args[s]) {
      p++;
      s++;
    } else if (p < pattern.length && pattern[p] === "*") {
      star = p++;
      mark = s;
    } else if (star !== -1) {
      p = star + 1;
      s = ++mark;
    } else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

/**
 * L'entrée correspond à `argv` (commande `/usr/bin/<nom>`) lancée en tant que `target` ; une entrée
 * `negated` qui correspond interdit la commande (à l'appelant d'en tenir compte).
 */
export function entryAllows(entry: SudoEntry, argv: string[], target: string): boolean {
  const runasOk = entry.runas === null ? target === "root" : entry.runas.users.includes("ALL") || entry.runas.users.includes(target) || (entry.runas.users.length === 0 && target === "root");
  if (!runasOk) return false;
  if (entry.cmd === "ALL") return true;
  const [path, ...args] = entry.cmd.split(/\s+/);
  const p = normalizeBin(path);
  if (p !== `/usr/bin/${argv[0]}` && p !== `/usr/sbin/${argv[0]}`) return false;
  return args.length === 0 || argsMatch(args.join(" "), argv.slice(1).join(" "));
}

/** Runas tel que l'affiche `sudo -l`. */
export function runasText(entry: SudoEntry): string {
  if (entry.runas === null) return "(root)";
  const users = entry.runas.users.join(", ") || "root";
  return entry.runas.groups.length > 0 ? `(${users} : ${entry.runas.groups.join(", ")})` : `(${users})`;
}
