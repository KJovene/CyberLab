import { MAX_OUTPUT } from "../commands/limits";
import type { Host, Service } from "../world/types";
import { VfsError } from "../world/vfs";

/**
 * Service FTP simulé (vsftpd) : configuration lue dans `/etc/vsftpd.conf` de l'hôte, comptes de
 * `Host.accounts`. Le client `ftp` et les tests de correction (et hydra) passent par les mêmes fonctions.
 *
 * Valeurs par défaut sans fichier (celles de vsftpd compilé) : `anonymous_enable=YES`,
 * `local_enable=NO`, `anon_root=/srv/ftp` (vsftpd prend sinon le dossier de l'utilisateur `ftp` ; ici
 * `/srv/ftp`, le dossier habituel des paquets Debian/Ubuntu). Une ligne invalide est ignorée (valeur
 * par défaut ou ligne valide précédente, comme pour sshd : P5-R9) ; pour une même clé, la dernière
 * ligne valide l'emporte.
 */

export const VSFTPD_CONF_PATH = "/etc/vsftpd.conf";
export const DEFAULT_ANON_ROOT = "/srv/ftp";

export interface FtpConfig {
  anonymousEnable: boolean;
  anonRoot: string;
  localEnable: boolean;
}

/** Service `ftp` d'un hôte (`version` : `vsftpd 3.0.5`, affiché par nmap ; la bannière en est dérivée). */
export function createFtpService(version = "vsftpd 3.0.5", port = 21): Service {
  return { port, protocol: "tcp", name: "ftp", version };
}

/** Bannière envoyée à la connexion : `220 (vsFTPd 3.0.5)`. */
export function ftpBanner(service: Pick<Service, "version">): string {
  const v = /(\d+\.\d+\.\d+)/.exec(service.version);
  return v ? `220 (vsFTPd ${v[1]})` : "220 (vsFTPd)";
}

const BOOL: Record<string, boolean> = { yes: true, true: true, 1: true, no: false, false: false, 0: false };

function readFile(host: Host, path: string): string | null {
  try {
    return host.vfs.read(path);
  } catch (e) {
    if (e instanceof VfsError) return null;
    throw e;
  }
}

/** Configuration de vsftpd (voir l'en-tête du fichier pour les défauts et les lignes invalides). */
export function ftpdConfig(host: Host): FtpConfig {
  const cfg: FtpConfig = { anonymousEnable: true, anonRoot: DEFAULT_ANON_ROOT, localEnable: false };
  const text = readFile(host, VSFTPD_CONF_PATH);
  if (text === null) return cfg;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const m = /^([a-z_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, key, value] = m;
    switch (key) {
      case "anonymous_enable":
      case "local_enable": {
        const b = BOOL[value.toLowerCase()];
        if (b === undefined) continue;
        if (key === "anonymous_enable") cfg.anonymousEnable = b;
        else cfg.localEnable = b;
        break;
      }
      case "anon_root":
        if (!value.startsWith("/")) continue;
        cfg.anonRoot = value.length > 1 ? value.replace(/\/+$/, "") || "/" : value;
        break;
    }
  }
  return cfg;
}

/** Identité d'une session ouverte : dossier racine visible, dossier de départ (chemins du serveur). */
export interface FtpIdentity {
  anonymous: boolean;
  user: string;
  /** Racine (`/` pour un compte local ; `anon_root` pour un anonyme, qui ne voit rien au-dessus). */
  root: string;
  /** Dossier de départ, relatif à la racine. */
  start: string;
}

const isAnonymousName = (user: string) => user === "anonymous" || user === "ftp";

/**
 * Réponse de vsftpd à `USER` : refus immédiat (`denied` : anonymes désactivés ; `anonymous-only` : pas
 * de comptes locaux) ou demande du mot de passe (`password`, même pour un compte inexistant).
 */
export function ftpUserCheck(host: Host, user: string): "denied" | "anonymous-only" | "password" {
  const cfg = ftpdConfig(host);
  if (isAnonymousName(user)) return cfg.anonymousEnable ? "password" : "denied";
  return cfg.localEnable || !cfg.anonymousEnable ? "password" : "anonymous-only";
}

/**
 * Connexion acceptée par vsftpd. Anonyme : `anonymous` ou `ftp`, n'importe quel mot de passe. Compte
 * local : `local_enable`, mot de passe de `Host.accounts` non vide ; `root` est refusé (`/etc/ftpusers`).
 */
export function ftpLogin(host: Host, user: string, password: string): FtpIdentity | null {
  const cfg = ftpdConfig(host);
  if (isAnonymousName(user)) {
    return cfg.anonymousEnable ? { anonymous: true, user, root: cfg.anonRoot, start: "/" } : null;
  }
  if (!cfg.localEnable || user === "root") return null;
  const account = host.accounts.find((a) => a.user === user);
  if (!account || account.password === "" || account.password !== password) return null;
  return { anonymous: false, user, root: "/", start: account.home ?? `/home/${user}` };
}

/** Chemin du serveur correspondant à un chemin vu par le client (relatif à la racine). */
export function ftpRealPath(id: FtpIdentity, virtual: string): string {
  if (id.root === "/") return virtual;
  return virtual === "/" ? id.root : id.root + virtual;
}

/** Chemin absolu (côté client) d'un argument, relatif au dossier courant ; `..` ne sort jamais de la racine. */
export function ftpResolve(host: Host, cwd: string, path: string): string {
  // `~` n'est pas développé par le serveur.
  return host.vfs.resolve(cwd, path, "~");
}

/** `cd` : nouveau dossier courant, ou `null` (`550 Failed to change directory.`). */
export function ftpChdir(host: Host, id: FtpIdentity, cwd: string, path: string): string | null {
  const target = ftpResolve(host, cwd, path);
  return host.vfs.stat(ftpRealPath(id, target)) === "dir" ? target : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");

/** `Dec 01 10:12` (UTC, horloge du monde). */
function listingDate(d: Date): string {
  return `${MONTHS[d.getUTCMonth()]} ${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

const encoder = new TextEncoder();

/**
 * Lignes de `LIST` (format de vsftpd : propriétaire et groupe `ftp`), ou `null` si le chemin n'existe
 * pas (`550 Failed to open file.`). Les fichiers cachés n'y figurent qu'avec `all` (`ls -a`). Bornée à
 * `MAX_OUTPUT` caractères.
 */
export function ftpList(host: Host, id: FtpIdentity, cwd: string, path: string | undefined, all: boolean, now: Date): string[] | null {
  const target = path === undefined ? cwd : ftpResolve(host, cwd, path);
  const real = ftpRealPath(id, target);
  const kind = host.vfs.stat(real);
  if (kind === null) return null;
  const date = listingDate(now);
  const line = (abs: string, name: string): string => {
    const dir = host.vfs.stat(abs) === "dir";
    const size = dir ? 4096 : encoder.encode(host.vfs.read(abs)).length;
    return `${dir ? "drwxr-xr-x" : "-rw-r--r--"} ${String(dir ? 2 : 1).padStart(4, " ")} ${"ftp".padEnd(8)} ${"ftp".padEnd(8)} ${String(size).padStart(8, " ")} ${date} ${name}`;
  };
  if (kind === "file") return [line(real, real.slice(real.lastIndexOf("/") + 1))];
  const lines: string[] = [];
  let size = 0;
  for (const name of host.vfs.list(real)) {
    if (!all && name.startsWith(".")) continue;
    const l = line(real === "/" ? `/${name}` : `${real}/${name}`, name);
    lines.push(l);
    size += l.length + 1;
    if (size > MAX_OUTPUT) break;
  }
  return lines;
}

/** `RETR` : contenu et chemin réel d'un fichier, ou `null` (`550 Failed to open file.`). */
export function ftpRetrieve(host: Host, id: FtpIdentity, cwd: string, path: string): { content: string; real: string } | null {
  const real = ftpRealPath(id, ftpResolve(host, cwd, path));
  if (host.vfs.stat(real) !== "file") return null;
  return { content: host.vfs.read(real), real };
}
