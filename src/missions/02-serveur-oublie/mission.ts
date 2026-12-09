import type { GameEvent } from "../../engine/events/eventLog";
import type { FixTest, MissionCorrection, MissionDefinition } from "../../engine/game/missionTypes";
import { connect } from "../../engine/net/netCalls";
import { ftpdConfig, ftpList, ftpLogin, ftpRealPath, ftpUserCheck, type FtpIdentity } from "../../engine/services/ftp";
import { findAccount, sshAuthMethods, sshdConfig, sshKeyLogin, sshPasswordLogin } from "../../engine/services/ssh";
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
import { createServeurOublieWorld, passwordAccounts } from "./world";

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

/** Comptes à essayer : deploy, et tout compte du fichier des mots de passe (un secret réutilisé ailleurs reste exposé). */
const accountNames = (host: Host) => [...new Set([DEPLOY_USER, ...passwordAccounts(host).map((a) => a.user)])];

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

const anonymousFtp: FixTest = {
  id: "ftp-anonyme",
  label: FIX_TESTS.ftpAnonyme,
  category: FIX_CATEGORIES.ftpAnonyme,
  check: (world) => {
    const host = target(world);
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
        detail: `Connexion anonyme acceptée avec le nom « ${name} »${shown}. Il faut anonymous_enable=NO dans vsftpd.conf (sans ce réglage, ou sans le fichier, vsftpd ouvre l'accès anonyme).`,
      };
    }
    return { passed: true, detail: "530 Permission denied. pour anonymous et ftp." };
  },
};

const oldKey: FixTest = {
  id: "ancienne-cle",
  label: FIX_TESTS.ancienneCle,
  category: PATH_CATEGORIES.cle,
  check: (world) => {
    const host = target(world);
    const conn = connect(world, TARGET_IP, 22);
    if (!conn.ok || conn.service.name !== "ssh") return { passed: true, detail: "Le port 22 ne répond pas." };
    for (const user of accountNames(host)) {
      if (sshKeyLogin(host, user, OLD_PRIVATE_KEY)) {
        return {
          passed: false,
          detail: `Clé acceptée pour « ${user} » : authorized_keys contient encore l'ancienne clé. sshd ne regarde que la clé, pas le commentaire de fin de ligne.`,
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
  check: (world) => {
    const host = target(world);
    const users = accountNames(host);
    for (const user of users) {
      for (const guess of GUESSES) {
        if (sshPasswordLogin(host, user, guess)) {
          const shown = guess === "" ? "un mot de passe vide (PermitEmptyPasswords yes)" : `le mot de passe « ${guess} »`;
          return { passed: false, detail: `SSH accepte ${shown} pour « ${user} ».` };
        }
        if (!ANONYMOUS_NAMES.includes(user) && ftpLogin(host, user, guess)) {
          return {
            passed: false,
            detail: `FTP accepte le mot de passe « ${guess} » pour « ${user} » : vsftpd accepte aussi les comptes du système (local_enable=YES), désactiver les mots de passe de SSH ne suffit pas.`,
          };
        }
      }
    }
    // Un mot de passe utilisable (SSH ou FTP) ne doit ni suivre la règle des notes ni être faible.
    const usable = sshdConfig(host).passwordAuthentication || ftpdConfig(host).localEnable;
    for (const a of passwordAccounts(host)) {
      if (!usable || a.password === "") continue;
      if (/deploy/i.test(a.password)) {
        return {
          passed: false,
          detail: `Le mot de passe de « ${a.user} » contient encore « Deploy » : c'est une variante de la règle des notes, la première qu'un attaquant essaiera.`,
        };
      }
      if (!isStrong(a.password)) {
        return {
          passed: false,
          detail: `Le mot de passe de « ${a.user} » est trop facile à deviner : au moins 12 caractères, avec des lettres, des chiffres et un symbole.`,
        };
      }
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
      check: (world) =>
        sshdConfig(target(world)).permitRootLogin === "no"
          ? { passed: true }
          : { passed: false, detail: `PermitRootLogin vaut « ${sshdConfig(target(world)).permitRootLogin} » (valeur par défaut d'OpenSSH : prohibit-password).` },
    },
    {
      id: "cles-seulement",
      label: FIX_TESTS.clesSeulement,
      category: FIX_CATEGORIES.ssh,
      check: (world) =>
        sshdConfig(target(world)).passwordAuthentication
          ? { passed: false, detail: "sshd accepte encore les mots de passe (PasswordAuthentication yes, ou absent : yes par défaut)." }
          : { passed: true },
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
