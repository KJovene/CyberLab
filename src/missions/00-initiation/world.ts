import { createHttpService } from "../../engine/services/http";
import { readText } from "../../engine/world/readText";
import type { Host, World } from "../../engine/world/types";
import { Vfs } from "../../engine/world/vfs";
import {
  ATTACKER_IP,
  HOSTS_FILE,
  INDEX_HTML,
  LOGIN_FAILED_HTML,
  LOGIN_FORM_HTML,
  MISSION_TXT,
  INDEX_PATH,
  TARGET_IP,
  USERS_CONF,
  USERS_PATH,
  adminPageHtml,
} from "./content";

const HTML = { "Content-Type": "text/html; charset=UTF-8" };

/**
 * Comptes de `users.conf`, une ligne `utilisateur:mot de passe` chacun (le mot de passe est lu sans les
 * espaces qui l'entourent ; une ligne sans « : » ou sans utilisateur est ignorée ; un mot de passe vide
 * désactive le compte).
 */
export function parseUsers(conf: string): { user: string; pass: string }[] {
  return conf.split("\n").flatMap((line) => {
    const i = line.indexOf(":");
    return i > 0 ? [{ user: line.slice(0, i), pass: line.slice(i + 1).trim() }] : [];
  });
}

/** Un compte au mot de passe vide est désactivé : il ne permet aucune connexion. */
function checkCredentials(host: Host, user: string, pass: string): boolean {
  // Fichier absent : aucun compte.
  return pass !== "" && parseUsers(readText(host, USERS_PATH) ?? "").some((a) => a.user === user && a.pass === pass);
}

export function createInitiationWorld(clock: () => Date): World {
  const attacker: Host = {
    ip: ATTACKER_IP,
    hostname: "kali",
    os: "Kali GNU/Linux Rolling",
    up: true,
    vfs: Vfs.fromRecord(
      { "/home/recrue/mission.txt": MISSION_TXT, "/etc/hosts": HOSTS_FILE },
      ["/etc"],
    ),
    services: [],
    accounts: [],
  };

  const target: Host = {
    ip: TARGET_IP,
    hostname: "web01.studiopixel.local",
    os: "Ubuntu 22.04",
    up: true,
    vfs: Vfs.fromRecord({
      [INDEX_PATH]: INDEX_HTML,
      [USERS_PATH]: USERS_CONF,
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
        routes: [
          {
            method: "GET",
            path: "/login",
            handle: () => ({ status: 200, headers: HTML, body: LOGIN_FORM_HTML }),
          },
          {
            method: "POST",
            path: "/login",
            handle: (req, ctx) => {
              const user = req.form.user;
              const pass = req.form.pass;
              if (user === undefined || pass === undefined || !checkCredentials(ctx.host, user, pass)) {
                return { status: 401, headers: HTML, body: LOGIN_FAILED_HTML };
              }
              ctx.emit({ type: "login_success", host: ctx.host.ip, service: "http", user });
              return { status: 200, headers: HTML, body: adminPageHtml(user) };
            },
          },
        ],
      }),
    ],
    accounts: [],
  };

  return { hosts: [attacker, target], attacker, clock };
}
