/**
 * Monde d'essai de l'étape 1 (réseau, site d'Apache) pour la comparaison aléatoire. Il n'est décrit qu'ici : ce
 * module le construit pour le moteur TypeScript, et `backend/crates/missions/examples/fuzz.rs` le reconstruit depuis
 * sa description en JSON. Celui de l'étape 2 (comptes, scripts, processus) est dans `../trial/`.
 */
import type { MissionDefinition } from "@/engine/game/missionTypes";
import type { Host } from "@/engine/world/types";
import { Vfs } from "@/engine/world/vfs";
import { getMission } from "@/missions";
import { buildService, type RouteSpec, type ServiceSpec } from "../trial/services";

type HostSpec = {
  ip: string;
  hostname: string;
  os: string;
  up: boolean;
  directories: string[];
  files: Record<string, string>;
  services: ServiceSpec[];
};
/** La première machine est celle du joueur. */
export type WorldSpec = { hosts: HostSpec[] };

/** Fichier de configuration d'Apache des machines qui en ont une : une partie peut le remplacer. */
export const APACHE_CONFIG_PATH = "/etc/apache2/a.conf";

const redirect = (method: string, path: string, status: number, location: string, header = "Location"): RouteSpec => ({
  kind: "fixed",
  method,
  path,
  status,
  headers: [[header, location]],
  body: "moved",
});

const ROUTES: RouteSpec[] = [
  redirect("GET", "/old", 301, "/login"),
  redirect("POST", "/old", 302, "sub/"),
  redirect("POST", "/keep", 307, "/echo?z=1", "location"),
  redirect("POST", "/see", 303, "http://10.10.0.20:8080/echo"),
  redirect("PUT", "/see", 303, "//x"),
  redirect("GET", "/tls", 308, "https://a/"),
  redirect("GET", "/ftp", 302, "FTP://a/"),
  redirect("GET", "/loop", 302, "loop"),
  redirect("GET", "/lost", 302, "http://nulle.part/"),
  redirect("GET", "/bad", 302, "http://:80"),
  { kind: "fixed", method: "GET", path: "/odd", status: 418, headers: [["X-é", "é"], ["server", "moi"], ["CONTENT-TYPE", "a/b"]], body: "é\n" },
  ...["GET", "POST", "PUT"].map((method): RouteSpec => ({ kind: "echo", method, path: "/echo" })),
];

const PLAYER_FILES = {
  "mission.txt": "Bienvenue",
  "w.txt": "a\tb\r\n\n\n\nfin",
  "c.txt": "\0\u0001\u001b\u007f\té€🔑\u0085\n\n\n\tx\nfin",
  vide: "",
  nl: "\n\n",
  "-n": "moins\n",
  "é t.txt": "accent\n",
  "d/f": "f\n",
  big: "x".repeat(2500),
  "🔑": "clé",
};

const SITE_FILES = {
  "index.html": "<h1>é</h1>\n",
  "a.TXT": "t",
  "sub/x.bin": "b".repeat(2000),
  "sub/é&<b>.html": "z",
  "sub/.cache": "z",
  "sub/old~": "z",
  "sub/a?b#c%d": "z",
  "sub/in/index.html": "in",
  "priv/s.txt": "s",
  "noidx/s.txt": "s",
  "a b/s.txt": "s",
  "di/index.html/x": "q",
};

const under = (directory: string, files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([name, text]) => [`${directory}/${name}`, text]));

const http = (port: number, version: string, routes: RouteSpec[] = ROUTES, apacheConfig: string[] = []): ServiceSpec => ({
  kind: "http",
  port,
  version,
  apacheConfig,
  routes,
});

/** Serveur web ; `config` : configuration d'Apache lue par son port 80. */
function webServer(ip: string, hostname: string, version: string, os: string, options: { up?: boolean; config?: string } = {}): HostSpec {
  const { up = true, config } = options;
  return {
    ip,
    hostname,
    os,
    up,
    directories: [],
    files: { ...under("/var/www/html", SITE_FILES), ...(config === undefined ? {} : { [APACHE_CONFIG_PATH]: config }) },
    services: [
      http(8080, version),
      { kind: "tcp", port: 22, name: "ssh", version: "OpenSSH 8.9p1" },
      http(80, version, ROUTES, config === undefined ? [] : [APACHE_CONFIG_PATH, "/etc/absent"]),
    ],
  };
}

const APACHE = "Apache httpd 2.4.52 ((Ubuntu))";
const NGINX = "nginx 1.18.0";

export const WORLD: WorldSpec = {
  hosts: [
    {
      ip: "10.10.0.2",
      hostname: "kali",
      os: "Kali GNU/Linux Rolling",
      up: true,
      directories: ["/etc", "/home/recrue/vd"],
      files: { ...under("/home/recrue", PLAYER_FILES), "/var/www/html/index.html": "local", "/etc/hosts": "127.0.0.1 localhost\n" },
      services: [http(8080, NGINX, [])],
    },
    webServer("10.10.0.200", "Web03.test.local", APACHE, "Ubuntu 22.04", {
      config: `<VirtualHost *:80>
  Options +Indexes \\
 -FollowSymLinks
 <Location /login>
 Deny from all
 </Location>
 Header onsuccess setifempty Server zz
 Header always setifempty Location q
</VirtualHost>
# Require all denied
<Location "/a b">
Require all denied
</Location>
`,
    }),
    webServer("10.10.0.10", "web01.test.local", APACHE, "Ubuntu 22.04", {
      config: `Header set X-A 1
Header always set X-B "a b"
<Directory /var/www/>
Options Indexes FollowSymLinks
Require all granted
</Directory>
<Directory /var/www/html/priv>
Require all denied
</Directory>
<Location /noidx>
Options -Indexes
</Location>
Header merge X-A 1
Header append X-A 2
Header unset Allow
<Files x>
Require all denied
</Files>
`,
    }),
    webServer("10.10.0.20", "web02", NGINX, "FreeBSD"),
    webServer("10.10.0.30", "eteinte", NGINX, "Linux", { up: false }),
    webServer("10.1.0.1", "loin", "Caddy 2 x", "linux"),
  ],
};

function buildHost(spec: HostSpec, apacheConfig: string | null): Host {
  const files = { ...spec.files };
  if (apacheConfig !== null && APACHE_CONFIG_PATH in files) files[APACHE_CONFIG_PATH] = apacheConfig;
  const { ip, hostname, os, up, directories } = spec;
  return { ip, hostname, os, up, vfs: Vfs.fromRecord(files, directories), services: spec.services.map(buildService), accounts: [] };
}

/** « Premier contact » dans le monde d'essai ; `apacheConfig` remplace la configuration d'Apache. */
export function trialMission(apacheConfig: string | null): MissionDefinition {
  return {
    ...getMission("initiation")!,
    createWorld: (clock) => {
      const hosts = WORLD.hosts.map((host) => buildHost(host, apacheConfig));
      return { hosts, attacker: hosts[0], clock };
    },
  };
}
