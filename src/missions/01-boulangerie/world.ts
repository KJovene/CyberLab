import { createHttpService } from "../../engine/services/http";
import { readText } from "../../engine/world/readText";
import type { Host, World } from "../../engine/world/types";
import { Vfs } from "../../engine/world/vfs";
import {
  APACHE_CONF,
  APACHE_CONF_PATH,
  ATTACKER_IP,
  BACKUP_BAK,
  BACKUP_PATH,
  GESTION_INDEX_HTML,
  GESTION_INDEX_PATH,
  HOSTS_FILE,
  INDEX_HTML,
  INDEX_PATH,
  LOGIN_FAILED_HTML,
  LOGIN_URL,
  MISSION_TXT,
  README_PATH,
  README_TXT,
  ROBOTS_PATH,
  ROBOTS_TXT,
  SITE_CONF,
  SITE_CONF_PATH,
  TARGET_HOSTNAME,
  TARGET_IP,
  USERS_CONF,
  USERS_PATH,
  dashboardHtml,
} from "./content";

const HTML = { "Content-Type": "text/html; charset=UTF-8" };

/**
 * Comptes de `users.conf` : une ligne `utilisateur:mot de passe` par compte, espaces autour retirés ;
 * lignes vides, commentaires (`#`) et lignes sans « : » ou sans utilisateur ignorés. Un mot de passe
 * vide désactive le compte.
 */
export function parseUsers(conf: string): { user: string; pass: string }[] {
  return conf.split("\n").flatMap((raw) => {
    const line = raw.trim();
    if (line.startsWith("#")) return [];
    const i = line.indexOf(":");
    const user = i > 0 ? line.slice(0, i).trim() : "";
    return user === "" ? [] : [{ user, pass: line.slice(i + 1).trim() }];
  });
}

/** Un compte au mot de passe vide est désactivé : il ne permet aucune connexion. */
function checkCredentials(host: Host, user: string, pass: string): boolean {
  return pass !== "" && parseUsers(readText(host, USERS_PATH) ?? "").some((a) => a.user === user && a.pass === pass);
}

export function createBoulangerieWorld(clock: () => Date): World {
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
    os: "Ubuntu 22.04",
    up: true,
    vfs: Vfs.fromRecord({
      [INDEX_PATH]: INDEX_HTML,
      [ROBOTS_PATH]: ROBOTS_TXT,
      [GESTION_INDEX_PATH]: GESTION_INDEX_HTML,
      [README_PATH]: README_TXT,
      [BACKUP_PATH]: BACKUP_BAK,
      [USERS_PATH]: USERS_CONF,
      [APACHE_CONF_PATH]: APACHE_CONF,
      [SITE_CONF_PATH]: SITE_CONF,
    }),
    services: [
      {
        port: 22,
        protocol: "tcp",
        name: "ssh",
        version: "OpenSSH 8.9p1 Ubuntu 3ubuntu0.10 (Ubuntu Linux; protocol 2.0)",
      },
      createHttpService({
        version: "Apache httpd 2.4.52 ((Ubuntu))",
        apacheConfig: [APACHE_CONF_PATH, SITE_CONF_PATH],
        routes: [
          {
            // Le script PHP du formulaire : en GET, il renvoie vers le formulaire.
            method: "GET",
            path: LOGIN_URL,
            handle: (req) => ({
              status: 302,
              headers: { ...HTML, Location: `http://${req.headers.Host ?? req.headers.host ?? TARGET_IP}/gestion/` },
              body: "",
            }),
          },
          {
            method: "POST",
            path: LOGIN_URL,
            handle: (req, ctx) => {
              const user = req.form.identifiant;
              const pass = req.form.motdepasse;
              if (user === undefined || pass === undefined || !checkCredentials(ctx.host, user, pass)) {
                return { status: 401, headers: HTML, body: LOGIN_FAILED_HTML };
              }
              ctx.emit({ type: "login_success", host: ctx.host.ip, service: "http", user });
              return { status: 200, headers: HTML, body: dashboardHtml(user) };
            },
          },
        ],
      }),
    ],
    accounts: [],
  };

  return { hosts: [attacker, target], attacker, clock };
}
