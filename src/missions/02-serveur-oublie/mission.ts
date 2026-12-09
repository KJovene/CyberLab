import type { GameEvent } from "../../engine/events/eventLog";
import type { FixTest, MissionCorrection, MissionDefinition } from "../../engine/game/missionTypes";
import { connect } from "../../engine/net/netCalls";
import { ftpdConfig, ftpList, ftpLogin, ftpRealPath, ftpUserCheck, type FtpIdentity } from "../../engine/services/ftp";
import { findAccount, sshAuthMethods, sshdConfig, sshKeyLogin, sshPasswordLogin } from "../../engine/services/ssh";
import { ReplayBudgetError } from "../../engine/shell/budget";
import { readText } from "../../engine/world/readText";
import type { Host, World } from "../../engine/world/types";
import {
  AUTHORIZED_KEYS_FIXED,
  AUTHORIZED_KEYS_PATH,
  BACKUP_PASSWORD,
  BACKUP_USER,
  BRIEFING,
  DEBRIEF,
  DEPLOY_USER,
  FIX_CATEGORIES,
  FIX_EXPLANATION,
  FIX_FILE_LABELS,
  FIX_TESTS,
  FLAG,
  FLAG_PATH,
  GUIDES,
  HINTS,
  NOTES_PATH,
  OBJECTIVE_LABELS,
  OLD_PRIVATE_KEY,
  PASSWORDS_FIXED,
  PASSWORDS_PATH,
  PATH_CATEGORIES,
  PATH_LABELS,
  SSHD_CONFIG_FIXED,
  SSHD_PATH,
  SUMMARY,
  TARGET_IP,
  TEAM_PRIVATE_KEY,
  TITLE,
  VSFTPD_CONF_FIXED,
  VSFTPD_PATH,
} from "./content";
import { createServeurOublieWorld } from "./world";

// --- Chemins vers le flag ---

const ANONYMOUS_NAMES = ["anonymous", "ftp"];

const isLogin = (e: GameEvent): e is Extract<GameEvent, { type: "login_success" }> => e.type === "login_success" && e.host === TARGET_IP;

/** Connexion SSH avec l'ancienne clé : sshd ne connaît pas d'autre clé que le joueur puisse détenir. */
const keyLogin = (e: GameEvent) => isLogin(e) && e.service === "ssh" && e.method === "publickey";

/** Connexion au compte deploy par mot de passe : SSH, ou FTP (vsftpd accepte les comptes du système). */
const passwordLogin = (e: GameEvent) =>
  isLogin(e) && e.user === DEPLOY_USER && ((e.service === "ssh" && e.method === "password") || e.service === "ftp");

const fileRead = (e: GameEvent, path: string) => e.type === "file_read" && e.host === TARGET_IP && e.path === path;

// --- Correction ---

const target = (world: World): Host => world.hosts.find((h) => h.ip === TARGET_IP)!;

/** Au-delà, la vérification est refusée (un serveur de sauvegarde a quelques comptes) : coût borné au rejeu. */
const MAX_ACCOUNTS = 50;
const TOO_MANY_ACCOUNTS = `Plus de ${MAX_ACCOUNTS} comptes dans ${PASSWORDS_PATH} : ce serveur n'en a que quelques-uns, vérification refusée.`;

/** Budget du rejeu serveur, consulté dans les boucles. */
function budget(shouldStop: (() => boolean) | undefined): void {
  if (shouldStop?.()) throw new ReplayBudgetError();
}

/**
 * Comptes à essayer : deploy, et tout compte du fichier des mots de passe (un secret réutilisé ailleurs
 * reste exposé) ; `null` au-delà de `MAX_ACCOUNTS`.
 */
function accountNames(host: Host): string[] | null {
  if (host.accounts.length > MAX_ACCOUNTS) return null;
  return [...new Set([DEPLOY_USER, ...host.accounts.map((a) => a.user)])];
}

/** Sur Ubuntu, sshd et vsftpd refusent de démarrer sans leur fichier de configuration. */
const sshdRunning = (host: Host) => readText(host, SSHD_PATH) !== null;
const vsftpdRunning = (host: Host) => readText(host, VSFTPD_PATH) !== null;
const SSHD_DOWN = `sshd ne démarre plus sans ${SSHD_PATH} : SSH est arrêté.`;
const VSFTPD_DOWN = `vsftpd ne démarre plus sans ${VSFTPD_PATH} (« 500 OOPS: cannot open config file:${VSFTPD_PATH} »).`;

/**
 * Valeurs posées dans les blocs `Match` de sshd_config (mots-clés en minuscules → valeurs valides).
 * `sshdConfig` ne lit que la section globale ; un bloc `Match` peut s'appliquer à n'importe quelle
 * connexion : la correction le prend en compte au pire.
 */
function matchValues(host: Host): Map<string, string[]> {
  const values = new Map<string, string[]>();
  const text = readText(host, SSHD_PATH);
  if (text === null) return values;
  let inMatch = false;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([A-Za-z]+)\s*(?:=\s*|\s+)(\S*)/.exec(line);
    if (!m) continue;
    const keyword = m[1].toLowerCase();
    if (keyword === "match") inMatch = true;
    else if (inMatch) values.set(keyword, [...(values.get(keyword) ?? []), m[2].toLowerCase()]);
  }
  return values;
}

const ROOT_VALUES = ["yes", "prohibit-password", "without-password", "forced-commands-only"];
const MATCH_NOTE = " (bloc Match pris en compte au pire)";

/** Réglages les plus permissifs des blocs `Match`, à appliquer avant de rejouer une attaque SSH. */
function permissiveMatch(host: Host): string[] {
  const match = matchValues(host);
  const has = (k: string, v: string) => match.get(k)?.includes(v) ?? false;
  return [
    ...(has("passwordauthentication", "yes") ? ["PasswordAuthentication yes"] : []),
    ...(has("permitemptypasswords", "yes") ? ["PermitEmptyPasswords yes"] : []),
    ...(has("pubkeyauthentication", "yes") ? ["PubkeyAuthentication yes"] : []),
  ];
}

/**
 * Monde d'une attaque SSH : les réglages permissifs des blocs `Match` passent en tête de sshd_config
 * (sshd garde la première valeur). Renvoie la mention à ajouter au détail, ou `""`.
 */
function worstCaseSshd(host: Host): string {
  const lines = permissiveMatch(host);
  if (lines.length === 0) return "";
  host.vfs.write(SSHD_PATH, `${lines.join("\n")}\n${readText(host, SSHD_PATH) ?? ""}`);
  return MATCH_NOTE;
}

/** Fichiers téléchargeables par une session FTP (chemins vus par le client), en descendant dans les dossiers. */
function ftpFiles(host: Host, id: FtpIdentity, now: Date, dir = "/", depth = 0): string[] {
  const rows = ftpList(host, id, dir, undefined, false, now) ?? [];
  return rows.flatMap((row) => {
    const name = row.slice(row.lastIndexOf(" ") + 1);
    const path = dir === "/" ? `/${name}` : `${dir}/${name}`;
    if (!row.startsWith("d")) return [path.slice(1)];
    return depth < 4 ? ftpFiles(host, id, now, path, depth + 1) : [];
  });
}

/** Mots de passe qu'un attaquant essaie après avoir lu la règle des notes (Deploy + année + !). */
const GUESSES = [
  "",
  "deploy",
  "Deploy",
  "Deploy!",
  ...Array.from({ length: 8 }, (_, i) => 2019 + i).flatMap((y) => [`Deploy${y}!`, `Deploy${y}`, `deploy${y}!`, `deploy${y}`]),
];

/** Mot de passe solide : au moins 12 caractères, avec lettres, chiffres et symbole. */
const isStrong = (p: string) => p.length >= 12 && /\p{L}/u.test(p) && /\d/.test(p) && /[^\p{L}\d]/u.test(p);

const LEET: Record<string, string> = { "0": "o", "3": "e", "4": "a", $: "s", "@": "a" };
/** Mots qu'un attaquant tire du serveur lui-même (règle des notes, nom du serveur, compte du NAS). */
const SERVER_WORDS = ["deploy", "sauvegarde", "srv"];
const YEAR = /(?<!\d)(?:19|20)\d\d(?!\d)/;

/** Formes « déguisées » d'un mot de passe : sans majuscules ni accents, chiffres-lettres remis en lettres. */
function plainForms(p: string): string[] {
  const base = p
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[034$@]/g, (c) => LEET[c]);
  return [base.replace(/1/g, "i"), base.replace(/1/g, "l")];
}

/** Pourquoi un mot de passe se devine, ou `null`. */
function guessable(p: string): string | null {
  const forms = plainForms(p);
  const word = SERVER_WORDS.find((w) => forms.some((f) => f.includes(w)));
  if (word) return `contient « ${word} » (même déguisé : majuscules, accents, 0 pour o, 3 pour e…), un mot que le serveur lui-même souffle à l'attaquant`;
  if (YEAR.test(p)) return "contient une année : la règle des notes (un mot + l'année) se devine";
  if (!isStrong(p)) return "est trop facile à deviner : au moins 12 caractères, avec des lettres, des chiffres et un symbole";
  return null;
}

const anonymousFtp: FixTest = {
  id: "ftp-anonyme",
  label: FIX_TESTS.ftpAnonyme,
  category: FIX_CATEGORIES.ftpAnonyme,
  check: (world) => {
    const host = target(world);
    if (!vsftpdRunning(host)) return { passed: true, detail: VSFTPD_DOWN };
    for (const name of ANONYMOUS_NAMES) {
      if (ftpUserCheck(host, name) !== "password") continue;
      const id = ftpLogin(host, name, "anonymous@example.com");
      if (!id) continue;
      if (host.vfs.stat(ftpRealPath(id, id.start)) !== "dir") {
        // vsftpd coupe la connexion (500 OOPS) : l'attaque échoue, mais l'accès reste activé.
        return {
          passed: true,
          detail: `vsftpd coupe la connexion anonyme (dossier ${id.root} introuvable), mais l'accès anonyme reste activé : anonymous_enable=NO est plus sûr.`,
        };
      }
      const files = ftpFiles(host, id, world.clock());
      const shown = files.length > 0 ? ` : ${files.slice(0, 4).join(", ")}${files.length > 4 ? "…" : ""} téléchargeable${files.length > 1 ? "s" : ""}` : "";
      return {
        passed: false,
        detail: `Connexion anonyme acceptée avec le nom « ${name} »${shown}. Il faut anonymous_enable=NO dans vsftpd.conf (absent ou invalide, ce réglage vaut YES).`,
      };
    }
    return { passed: true, detail: "530 Permission denied. pour anonymous et ftp." };
  },
};

const oldKey: FixTest = {
  id: "ancienne-cle",
  label: FIX_TESTS.ancienneCle,
  category: PATH_CATEGORIES.cle,
  check: (world, _events, shouldStop) => {
    const host = target(world);
    const conn = connect(world, TARGET_IP, 22);
    if (!conn.ok || conn.service.name !== "ssh") return { passed: true, detail: "Le port 22 ne répond pas." };
    if (!sshdRunning(host)) return { passed: true, detail: SSHD_DOWN };
    const users = accountNames(host);
    if (users === null) return { passed: false, detail: TOO_MANY_ACCOUNTS };
    const note = worstCaseSshd(host);
    for (const user of users) {
      budget(shouldStop);
      if (sshKeyLogin(host, user, OLD_PRIVATE_KEY)) {
        return {
          passed: false,
          detail: `Clé acceptée pour « ${user} »${note} : authorized_keys contient encore l'ancienne clé. sshd ne regarde que la clé, pas le commentaire de fin de ligne.`,
        };
      }
    }
    return { passed: true, detail: `${DEPLOY_USER}@${TARGET_IP}: Permission denied (${sshAuthMethods(sshdConfig(host))}).` };
  },
};

const guessedPassword: FixTest = {
  id: "mot-de-passe-devine",
  label: FIX_TESTS.motDePasse,
  category: PATH_CATEGORIES.motDePasse,
  check: (world, _events, shouldStop) => {
    const host = target(world);
    const users = accountNames(host);
    if (users === null) return { passed: false, detail: TOO_MANY_ACCOUNTS };
    const ssh = sshdRunning(host);
    const ftp = vsftpdRunning(host);
    const note = ssh ? worstCaseSshd(host) : "";
    for (const user of users) {
      budget(shouldStop);
      for (const guess of GUESSES) {
        if (ssh && sshPasswordLogin(host, user, guess)) {
          const shown = guess === "" ? "un mot de passe vide (PermitEmptyPasswords yes)" : `le mot de passe « ${guess} »`;
          return { passed: false, detail: `SSH accepte ${shown} pour « ${user} »${note}.` };
        }
        if (ftp && !ANONYMOUS_NAMES.includes(user) && ftpLogin(host, user, guess)) {
          return {
            passed: false,
            detail: `FTP accepte le mot de passe « ${guess} » pour « ${user} » : vsftpd accepte aussi les comptes du système (local_enable=YES), désactiver les mots de passe de SSH ne suffit pas.`,
          };
        }
      }
    }
    // Un mot de passe utilisable (SSH ou FTP) ne doit ni suivre la règle des notes ni être faible.
    const usable = (ssh && sshdConfig(host).passwordAuthentication) || (ftp && ftpdConfig(host).localEnable);
    for (const a of host.accounts) {
      if (!usable || a.password === "") continue;
      const why = guessable(a.password);
      if (why) return { passed: false, detail: `Le mot de passe de « ${a.user} » ${why}${note}.` };
    }
    return { passed: true, detail: "Aucun mot de passe déduit des notes n'est accepté, ni en SSH ni en FTP." };
  },
};

const correction: MissionCorrection = {
  files: [
    { host: TARGET_IP, path: VSFTPD_PATH, label: FIX_FILE_LABELS.vsftpd, language: "ini" },
    { host: TARGET_IP, path: AUTHORIZED_KEYS_PATH, label: FIX_FILE_LABELS.authorizedKeys, language: "text" },
    { host: TARGET_IP, path: SSHD_PATH, label: FIX_FILE_LABELS.sshd, language: "text" },
    { host: TARGET_IP, path: PASSWORDS_PATH, label: FIX_FILE_LABELS.passwords, language: "text" },
  ],
  attacks: [anonymousFtp, oldKey, guessedPassword],
  functional: [
    {
      id: "ftp-sauvegarde",
      label: FIX_TESTS.ftpSauvegarde,
      category: FIX_CATEGORIES.ftp,
      check: (world) => {
        const host = target(world);
        const conn = connect(world, TARGET_IP, 21);
        if (!conn.ok || conn.service.name !== "ftp") return { passed: false, detail: "Le serveur FTP ne répond plus." };
        if (!vsftpdRunning(host)) return { passed: false, detail: `${VSFTPD_DOWN} Le NAS ne récupère plus les archives.` };
        const check = ftpUserCheck(host, BACKUP_USER);
        if (check !== "password" || !ftpdConfig(host).localEnable) {
          return {
            passed: false,
            detail: `vsftpd refuse les comptes du système (local_enable n'est pas à YES${check === "anonymous-only" ? " : « 530 This FTP server is anonymous only. »" : ""}) : le NAS ne récupère plus les archives.`,
          };
        }
        const id = ftpLogin(host, BACKUP_USER, BACKUP_PASSWORD);
        if (!id) {
          return {
            passed: false,
            detail: `« 530 Login incorrect. » pour ${BACKUP_USER} : le NAS se connecte avec le mot de passe qu'il connaît, laisse ce compte tel quel dans ${PASSWORDS_PATH}.`,
          };
        }
        if (host.vfs.stat(ftpRealPath(id, id.start)) !== "dir") return { passed: false, detail: `500 OOPS: cannot change directory:${id.start}` };
        return { passed: true };
      },
    },
    {
      id: "ssh-equipe",
      label: FIX_TESTS.sshEquipe,
      category: FIX_CATEGORIES.ssh,
      check: (world) => {
        const host = target(world);
        const conn = connect(world, TARGET_IP, 22);
        if (!conn.ok || conn.service.name !== "ssh") return { passed: false, detail: "Le serveur SSH ne répond plus." };
        if (!sshdRunning(host)) return { passed: false, detail: `${SSHD_DOWN} L'équipe ne peut plus se connecter.` };
        if (matchValues(host).get("pubkeyauthentication")?.includes("no")) {
          return { passed: false, detail: `Un bloc Match désactive PubkeyAuthentication${MATCH_NOTE} : l'équipe risque de ne plus pouvoir se connecter.` };
        }
        if (sshKeyLogin(host, DEPLOY_USER, TEAM_PRIVATE_KEY)) return { passed: true };
        const cfg = sshdConfig(host);
        const detail = !cfg.pubkeyAuthentication
          ? "PubkeyAuthentication no : sshd refuse toutes les clés, l'équipe ne peut plus se connecter."
          : !findAccount(host, DEPLOY_USER)
            ? `Le compte ${DEPLOY_USER} n'existe plus dans ${PASSWORDS_PATH} : l'équipe ne peut plus déployer.`
            : "La clé de l'équipe (equipe-it@poste-admin) n'est plus dans authorized_keys : ne retire que l'ancienne clé.";
        return { passed: false, detail };
      },
    },
  ],
  hardening: [
    {
      id: "root-ssh",
      label: FIX_TESTS.rootSsh,
      category: FIX_CATEGORIES.ssh,
      check: (world) => {
        const host = target(world);
        const value = sshdConfig(host).permitRootLogin;
        if (value !== "no") return { passed: false, detail: `PermitRootLogin vaut « ${value} » (valeur par défaut d'OpenSSH : prohibit-password).` };
        const match = matchValues(host).get("permitrootlogin")?.find((v) => ROOT_VALUES.includes(v));
        return match
          ? { passed: false, detail: `Un bloc Match remet PermitRootLogin à « ${match} »${MATCH_NOTE}.` }
          : { passed: true };
      },
    },
    {
      id: "cles-seulement",
      label: FIX_TESTS.clesSeulement,
      category: FIX_CATEGORIES.ssh,
      check: (world) => {
        const host = target(world);
        if (sshdConfig(host).passwordAuthentication) {
          return { passed: false, detail: "sshd accepte encore les mots de passe (PasswordAuthentication yes, ou absent : yes par défaut)." };
        }
        return matchValues(host).get("passwordauthentication")?.includes("yes")
          ? { passed: false, detail: `Un bloc Match remet PasswordAuthentication à « yes »${MATCH_NOTE}.` }
          : { passed: true };
      },
    },
  ],
  explanation: FIX_EXPLANATION,
  reference: [
    { host: TARGET_IP, path: VSFTPD_PATH, content: VSFTPD_CONF_FIXED },
    { host: TARGET_IP, path: AUTHORIZED_KEYS_PATH, content: AUTHORIZED_KEYS_FIXED },
    { host: TARGET_IP, path: SSHD_PATH, content: SSHD_CONFIG_FIXED },
    { host: TARGET_IP, path: PASSWORDS_PATH, content: PASSWORDS_FIXED },
  ],
};

export const serveurOublie: MissionDefinition = {
  id: "serveur-oublie",
  order: 2,
  title: TITLE,
  domain: "reseau",
  difficulty: 2,
  xp: 250,
  requires: ["boulangerie"],
  summary: SUMMARY,
  briefing: BRIEFING,
  scope: [TARGET_IP],
  objectives: [
    {
      id: "scanner",
      label: OBJECTIVE_LABELS.scanner,
      guide: GUIDES.scanner,
      isDone: (ev) => ev.some((e) => e.type === "port_discovered" && e.host === TARGET_IP && e.port === 21),
      hints: HINTS.scanner,
    },
    {
      id: "ftp-anonyme",
      label: OBJECTIVE_LABELS.ftpAnonyme,
      guide: GUIDES.ftpAnonyme,
      isDone: (ev) => ev.some((e) => isLogin(e) && e.service === "ftp" && ANONYMOUS_NAMES.includes(e.user)),
      hints: HINTS.ftpAnonyme,
    },
    {
      id: "notes",
      label: OBJECTIVE_LABELS.notes,
      guide: GUIDES.notes,
      isDone: (ev) => ev.some((e) => fileRead(e, NOTES_PATH)),
      hints: HINTS.notes,
    },
    {
      id: "connexion",
      label: OBJECTIVE_LABELS.connexion,
      guide: GUIDES.connexion,
      isDone: (ev) => ev.some((e) => isLogin(e) && e.user === DEPLOY_USER),
      hints: HINTS.connexion,
    },
    {
      id: "lire-flag",
      label: OBJECTIVE_LABELS.lireFlag,
      guide: GUIDES.lireFlag,
      isDone: (ev) => ev.some((e) => fileRead(e, FLAG_PATH)),
      hints: HINTS.lireFlag,
    },
    {
      id: "flag",
      label: OBJECTIVE_LABELS.flag,
      guide: GUIDES.flag,
      isDone: (ev) => ev.some((e) => e.type === "flag_submitted" && e.correct),
      hints: HINTS.flag,
    },
  ],
  flag: FLAG,
  paths: [
    { id: "cle-ftp", label: PATH_LABELS.cle, category: PATH_CATEGORIES.cle, achieved: (ev) => ev.some(keyLogin) },
    { id: "mot-de-passe-devine", label: PATH_LABELS.motDePasse, category: PATH_CATEGORIES.motDePasse, achieved: (ev) => ev.some(passwordLogin) },
  ],
  debrief: DEBRIEF,
  createWorld: createServeurOublieWorld,
  correction,
};
