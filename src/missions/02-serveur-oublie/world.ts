import { createFtpService } from "../../engine/services/ftp";
import { createHttpService } from "../../engine/services/http";
import { createSshService } from "../../engine/services/ssh";
import { readText } from "../../engine/world/readText";
import type { Account, Host, World } from "../../engine/world/types";
import { Vfs } from "../../engine/world/vfs";
import { parseAccounts } from "../shared/fixKit";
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
 * Comptes de `/etc/cyberlab/passwords` (format commun : `parseAccounts`). Un mot de passe vide verrouille
 * le compte (sshd et vsftpd refusent un mot de passe vide).
 */
export function parsePasswords(text: string): Account[] {
  return parseAccounts(text).map((a) => ({ user: a.user, password: a.pass }));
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
  // Droits : fichiers du système à root (0644, dossiers 0755), dossiers personnels à leur compte (0750,
  // `.ssh` 0700, `authorized_keys` 0600 : préparation du monde) ; les mots de passe en clair ne sont lisibles
  // que par root.
  target.vfs.setAttrs(PASSWORDS_PATH, { mode: 0o600 });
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
