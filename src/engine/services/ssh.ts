import type { Account, Host, Service } from "../world/types";
import { VfsError } from "../world/vfs";

/**
 * Service SSH simulé (sshd d'OpenSSH) : configuration lue dans le système de fichiers de l'hôte, comptes
 * de `Host.accounts`, clés autorisées dans `~/.ssh/authorized_keys`. Aucune cryptographie : une « clé
 * publique » est dérivée de façon déterministe du contenu exact de la clé privée, l'empreinte de l'hôte
 * de son adresse. Les tests de correction (et hydra) passent par les mêmes fonctions que le client `ssh`.
 */

export const SSHD_CONFIG_PATH = "/etc/ssh/sshd_config";

export type PermitRootLogin = "yes" | "prohibit-password" | "forced-commands-only" | "no";

export interface SshdConfig {
  passwordAuthentication: boolean;
  pubkeyAuthentication: boolean;
  permitRootLogin: PermitRootLogin;
  permitEmptyPasswords: boolean;
}

/** Service `ssh` d'un hôte (bannière dérivée de `version` : `OpenSSH 8.9p1 Ubuntu 3ubuntu0.10 (…)`). */
export function createSshService(version: string, port = 22): Service {
  return { port, protocol: "tcp", name: "ssh", version };
}

const BOOL: Record<string, boolean> = { yes: true, no: false };
const ROOT: Record<string, PermitRootLogin> = {
  yes: "yes",
  "prohibit-password": "prohibit-password",
  "without-password": "prohibit-password",
  "forced-commands-only": "forced-commands-only",
  no: "no",
};

function readFile(host: Host, path: string): string | null {
  try {
    return host.vfs.read(path);
  } catch (e) {
    if (e instanceof VfsError) return null;
    throw e;
  }
}

/**
 * Configuration de sshd (valeurs par défaut d'OpenSSH sans fichier). Comme sshd : mots-clés insensibles
 * à la casse, `#` commente, la première valeur lue l'emporte, la section globale s'arrête au premier
 * `Match`, les mots-clés non simulés sont ignorés. Une valeur invalide est ignorée elle aussi (P5-R9) :
 * sshd reste joignable et le mot-clé garde sa valeur par défaut (ou celle d'une ligne valide suivante),
 * de sorte que ssh, nmap et nc restent cohérents quelle que soit la correction du joueur.
 */
export function sshdConfig(host: Host): SshdConfig {
  const cfg: SshdConfig = {
    passwordAuthentication: true,
    pubkeyAuthentication: true,
    permitRootLogin: "prohibit-password",
    permitEmptyPasswords: false,
  };
  const text = readFile(host, SSHD_CONFIG_PATH);
  if (text === null) return cfg;
  const seen = new Set<string>();
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    if (line === "") continue;
    const m = /^([A-Za-z]+)\s*(?:=\s*|\s+)(\S*)/.exec(line);
    const keyword = (m?.[1] ?? line).toLowerCase();
    if (keyword === "match") break;
    if (!m || seen.has(keyword)) continue;
    const value = m[2].toLowerCase();
    switch (keyword) {
      case "passwordauthentication":
      case "pubkeyauthentication":
      case "permitemptypasswords": {
        if (!Object.hasOwn(BOOL, value)) continue;
        seen.add(keyword);
        const field =
          keyword === "passwordauthentication" ? "passwordAuthentication" : keyword === "pubkeyauthentication" ? "pubkeyAuthentication" : "permitEmptyPasswords";
        cfg[field] = BOOL[value];
        break;
      }
      case "permitrootlogin":
        if (!Object.hasOwn(ROOT, value)) continue;
        seen.add(keyword);
        cfg.permitRootLogin = ROOT[value];
        break;
    }
  }
  return cfg;
}

/** Méthodes annoncées par sshd dans `Permission denied (…)`. */
export function sshAuthMethods(cfg: SshdConfig): string {
  return [cfg.pubkeyAuthentication ? "publickey" : null, cfg.passwordAuthentication ? "password" : null].filter(Boolean).join(",");
}

export function findAccount(host: Host, user: string): Account | undefined {
  return host.accounts.find((a) => a.user === user);
}

export function accountHome(account: Account): string {
  return account.home ?? (account.user === "root" ? "/root" : `/home/${account.user}`);
}

/** Connexion par mot de passe acceptée par sshd (compte, mot de passe, configuration). */
export function sshPasswordLogin(host: Host, user: string, password: string): boolean {
  const cfg = sshdConfig(host);
  if (!cfg.passwordAuthentication) return false;
  const account = findAccount(host, user);
  if (!account) return false;
  if (account.user === "root" && cfg.permitRootLogin !== "yes") return false;
  if (account.password === "" && !cfg.permitEmptyPasswords) return false;
  return account.password === password;
}

/** Connexion par clé acceptée par sshd : la clé publique dérivée figure dans `~/.ssh/authorized_keys`. */
export function sshKeyLogin(host: Host, user: string, privateKey: string): boolean {
  const cfg = sshdConfig(host);
  if (!cfg.pubkeyAuthentication) return false;
  const account = findAccount(host, user);
  if (!account) return false;
  if (account.user === "root" && (cfg.permitRootLogin === "no" || cfg.permitRootLogin === "forced-commands-only")) return false;
  const pub = sshPublicKey(privateKey);
  const authorized = readFile(host, `${accountHome(account)}/.ssh/authorized_keys`);
  if (pub === null || authorized === null) return false;
  return authorized.split("\n").some((line) => {
    if (line.trim().startsWith("#")) return false;
    // `[options] type clé [commentaire]` : on cherche le couple type + clé, où qu'il soit.
    const words = line.trim().split(/\s+/);
    return words.some((w, i) => `${w} ${words[i + 1]}` === pub);
  });
}

const PRIVATE_KEY = /^-----BEGIN ((?:OPENSSH|RSA|EC|DSA) )?PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END \1?PRIVATE KEY-----$/;

const normalizeKey = (text: string) => text.replace(/\r\n/g, "\n").trim();

/** Le fichier ressemble à une clé privée (sinon : `Load key "…": invalid format`). */
export function isPrivateKey(text: string): boolean {
  return PRIVATE_KEY.test(normalizeKey(text));
}

/** Octets pseudo-aléatoires déterministes dérivés d'une chaîne (FNV-1a puis xorshift32). */
function derivedBytes(seed: string, n: number): number[] {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  const out: number[] = [];
  let x = h || 1;
  while (out.length < n) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    out.push(x & 0xff);
  }
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64(bytes: number[], pad: boolean): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = bytes.slice(i, i + 3);
    const n = (a << 16) | (b << 8) | c;
    const chars = Math.min(4, Math.ceil(((bytes.length - i) * 8) / 6));
    for (let k = 0; k < chars; k++) s += B64[(n >> (18 - 6 * k)) & 63];
  }
  return pad ? s.padEnd(Math.ceil(s.length / 4) * 4, "=") : s;
}

/** Blob d'une clé ed25519 au format SSH (`string "ssh-ed25519"`, `string <32 octets>`), en base64. */
function ed25519Blob(key: number[]): string {
  const type = [..."ssh-ed25519"].map((c) => c.charCodeAt(0));
  return base64([0, 0, 0, type.length, ...type, 0, 0, 0, key.length, ...key], true);
}

/** Clé publique (`ssh-ed25519 AAAA…`) correspondant à une clé privée, ou `null` si ce n'en est pas une. */
export function sshPublicKey(privateKey: string): string | null {
  if (!isPrivateKey(privateKey)) return null;
  return `ssh-ed25519 ${ed25519Blob(derivedBytes(`key:${normalizeKey(privateKey)}`, 32))}`;
}

/** Clé publique de l'hôte (ligne de `known_hosts` sans le nom). */
export function hostPublicKey(host: Host): string {
  return `ssh-ed25519 ${ed25519Blob(derivedBytes(`hostkey:${host.ip}`, 32))}`;
}

/** Empreinte de la clé de l'hôte, telle qu'affichée par ssh (`SHA256:` + 43 caractères base64). */
export function hostKeyFingerprint(host: Host): string {
  return `SHA256:${base64(derivedBytes(`fingerprint:${host.ip}`, 32), false)}`;
}

const UBUNTU: Record<string, { release: string; kernel: string }> = {
  "18.04": { release: "18.04.6", kernel: "4.15.0-213-generic" },
  "20.04": { release: "20.04.6", kernel: "5.4.0-169-generic" },
  "22.04": { release: "22.04.4", kernel: "5.15.0-91-generic" },
  "24.04": { release: "24.04.1", kernel: "6.8.0-45-generic" },
};

/** Message d'accueil après connexion : `/etc/motd` s'il existe, sinon celui d'Ubuntu (court), sinon rien. */
export function sshMotd(host: Host): string {
  const motd = readFile(host, "/etc/motd");
  if (motd !== null) return motd;
  const m = /Ubuntu (\d+\.\d+)/.exec(host.os);
  if (!m) return "";
  const { release, kernel } = UBUNTU[m[1]] ?? { release: m[1], kernel: "5.15.0-91-generic" };
  return [
    `Welcome to Ubuntu ${release} LTS (GNU/Linux ${kernel} x86_64)`,
    "",
    " * Documentation:  https://help.ubuntu.com",
    " * Management:     https://landscape.canonical.com",
    " * Support:        https://ubuntu.com/pro",
    "",
  ].join("\n");
}
