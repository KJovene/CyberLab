import type { Host, World } from "../../engine/world/types";
import { Vfs } from "../../engine/world/vfs";
import { installPrograms } from "../shared/linuxSystem";
import { DOWN, HOST_IP, HOSTNAME, LIST_PATH, MACHINES, REPORT_PATH, SCRIPT_PATH, SCRIPTS_DIR, TICKET_PATH, TICKET_TXT } from "./content";

const NAMES = new Set(MACHINES.map(([name]) => name));

/**
 * Rapport juste : il nomme la machine injoignable, et aucune autre machine de la liste (les noms sont cherchés
 * comme des mots : « borne-wifi-rdc injoignable » convient, « box-internet OK » non). La casse est libre.
 */
export function reportIsCorrect(content: string): boolean {
  const named = new Set((content.toLowerCase().match(/[a-z0-9][a-z0-9-]*/g) ?? []).filter((w) => NAMES.has(w)));
  return named.size === 1 && named.has(DOWN);
}

/** Le script contient une commande ping (le mot, hors commentaire). */
export function scriptPings(content: string): boolean {
  return content.split("\n").some((line) => /(^|[\s;|&(])ping\s/.test(line.replace(/(^|\s)#.*$/, "")));
}

const HOSTS_FILE = `127.0.0.1\tlocalhost
127.0.1.1\t${HOSTNAME}
${HOST_IP}\t${HOSTNAME}

# Réseau du bureau (Atelier Lumen)
${MACHINES.map(([name, ip]) => `${ip}\t${name}`).join("\n")}
`;

/** Une machine du réseau, vue du poste : elle répond au ping, ou pas (éteinte, débranchée). */
function machine(name: string, ip: string): Host {
  return { ip, hostname: name, os: "Linux", up: name !== DOWN, vfs: Vfs.fromRecord({}), services: [], accounts: [] };
}

/**
 * Poste d'administration d'Atelier Lumen (192.168.10.5), sur le réseau du bureau : la machine du joueur, et
 * les 20 machines de la liste de Sophie. Une seule ne répond pas ; rien sur le poste ne dit laquelle.
 */
export function createScriptWorld(clock: () => Date): World {
  const now = clock().getTime();
  const vfs = Vfs.fromRecord(
    {
      [TICKET_PATH]: TICKET_TXT,
      [LIST_PATH]: `${MACHINES.map(([name]) => name).join("\n")}\n`,
      "/etc/hosts": HOSTS_FILE,
    },
    [SCRIPTS_DIR, "/home/sophie"],
  );
  vfs.setAttrs(LIST_PATH, { mtime: new Date(now - 30 * 86_400_000) });
  installPrograms(vfs, new Date(now - 120 * 86_400_000));

  const host: Host = {
    ip: HOST_IP,
    hostname: HOSTNAME,
    os: "Debian GNU/Linux 12 (bookworm)",
    up: true,
    vfs,
    services: [{ port: 22, protocol: "tcp", name: "ssh", version: "OpenSSH 9.2p1 Debian 2+deb12u3 (protocol 2.0)" }],
    accounts: [
      { user: "recrue", password: "recrue", uid: 1000, gid: 1000 },
      { user: "sophie", password: "Lumen-Sophie-Admin-9!", uid: 1001, gid: 1001 },
    ],
    watches: [
      // Le script demandé, écrit pour de bon : il lance ping (un fichier vide ou créé par touch ne compte pas).
      { path: SCRIPT_PATH, check: "script", test: scriptPings },
      // « rapport » : le contenu en fin de ligne ; « rapport-script » : ce qu'un script lancé à l'invite y a écrit
      // lui-même (P7-R33), testé à sa fin.
      { path: REPORT_PATH, check: "rapport", test: reportIsCorrect, script: "rapport-script" },
    ],
  };
  return { hosts: [host, ...MACHINES.map(([name, ip]) => machine(name, ip))], attacker: host, clock };
}
