import { createFtpService } from "../../engine/services/ftp";
import { createHttpService } from "../../engine/services/http";
import { createSshService } from "../../engine/services/ssh";
import { readText } from "../../engine/world/readText";
import type { Account, Host, World } from "../../engine/world/types";
import { Vfs } from "../../engine/world/vfs";
import {
  ARCHIVES_INDEX,
  ATTACKER_IP,
  AUTHORIZED_KEYS,
  AUTHORIZED_KEYS_PATH,
  FLAG,
  FLAG_PATH,
  HOSTS_FILE,
  INDEX_HTML,
  INDEX_PATH,
  MISSION_TXT,
  NOTES_PATH,
  NOTES_TXT,
  OLD_KEY_PATH,
  OLD_KEY_PUB_PATH,
  OLD_PRIVATE_KEY,
  OLD_PUBLIC_KEY_LINE,
  PASSWORDS,
  PASSWORDS_PATH,
  SSHD_CONFIG,
  SSHD_PATH,
  TARGET_HOSTNAME,
  TARGET_IP,
  VSFTPD_CONF,
  VSFTPD_PATH,
} from "./content";

/**
 * Comptes de `/etc/cyberlab/passwords` : une ligne `utilisateur:mot de passe` par compte, espaces autour
 * retirés ; lignes vides, commentaires (`#`) et lignes sans « : » ou sans utilisateur ignorés. Un mot de
 * passe vide verrouille le compte (sshd et vsftpd refusent un mot de passe vide).
 */
export function parsePasswords(text: string): Account[] {
  return text.split("\n").flatMap((raw) => {
    const line = raw.trim();
    if (line.startsWith("#")) return [];
    const i = line.indexOf(":");
    const user = i > 0 ? line.slice(0, i).trim() : "";
    return user === "" ? [] : [{ user, password: line.slice(i + 1).trim() }];
  });
}


export function createServeurOublieWorld(clock: () => Date): World {
  const attacker: Host = {
    ip: ATTACKER_IP,
    hostname: "kali",
    os: "Kali GNU/Linux Rolling",
    up: true,
    vfs: Vfs.fromRecord({ "/home/recrue/mission.txt": MISSION_TXT, "/etc/hosts": HOSTS_FILE }, ["/etc"]),
    services: [],
    accounts: [],
  };

  const target: Host = {
    ip: TARGET_IP,
    hostname: TARGET_HOSTNAME,
    os: "Ubuntu 20.04",
    up: true,
    vfs: Vfs.fromRecord({
      [VSFTPD_PATH]: VSFTPD_CONF,
      [SSHD_PATH]: SSHD_CONFIG,
      [PASSWORDS_PATH]: PASSWORDS,
      [AUTHORIZED_KEYS_PATH]: AUTHORIZED_KEYS,
      [FLAG_PATH]: `${FLAG}\n`,
      [NOTES_PATH]: NOTES_TXT,
      [OLD_KEY_PATH]: OLD_PRIVATE_KEY,
      [OLD_KEY_PUB_PATH]: `${OLD_PUBLIC_KEY_LINE}\n`,
      "/home/sauvegarde/archives/index.txt": ARCHIVES_INDEX,
      [INDEX_PATH]: INDEX_HTML,
    }),
    services: [
      createFtpService("vsftpd 3.0.3"),
      createSshService("OpenSSH 8.2p1 Ubuntu 4ubuntu0.9 (Ubuntu Linux; protocol 2.0)"),
      createHttpService({ version: "Apache httpd 2.4.41 ((Ubuntu))" }),
    ],
    // Remplacé ci-dessous par une lecture du fichier des mots de passe (corrigeable).
    accounts: [],
  };
  // Comptes relus à chaque connexion : un mot de passe changé dans le fichier prend effet aussitôt. Le
  // fichier n'est analysé qu'à chaque changement de contenu (les tests de correction en font des milliers).
  let cache: { text: string | null; accounts: Account[] } = { text: null, accounts: [] };
  Object.defineProperty(target, "accounts", {
    get: () => {
      const text = readText(target, PASSWORDS_PATH);
      if (text !== cache.text) cache = { text, accounts: parsePasswords(text ?? "") };
      return cache.accounts;
    },
    enumerable: true,
  });

  return { hosts: [attacker, target], attacker, clock };
}
