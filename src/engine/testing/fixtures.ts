import { EventLog } from "../events/eventLog";
import { createDefaultRegistry } from "../commands/registry";
import { ShellSession } from "../shell/session";
import { createHttpService } from "../services/http";
import type { World } from "../world/types";
import { credFor } from "../world/users";
import { Vfs } from "../world/vfs";

export function makeTestWorld(clock: () => Date = () => new Date("2026-12-08T13:32:00Z")): World {
  const attacker = {
    ip: "10.10.0.2",
    hostname: "kali",
    os: "Kali GNU/Linux",
    up: true,
    vfs: Vfs.fromRecord({
      "/home/recrue/mission.txt": "Bienvenue",
      "/home/recrue/notes/todo.txt": "scanner\nvisiter\n",
    }, ["/etc"]),
    services: [],
    accounts: [],
  };
  const target = {
    ip: "10.10.0.10",
    hostname: "web01.test.local",
    os: "Linux",
    up: true,
    vfs: Vfs.fromRecord({ "/var/www/html/index.html": "<h1>Test</h1>" }),
    services: [
      { port: 22, protocol: "tcp" as const, name: "ssh", version: "OpenSSH 8.9p1" },
      createHttpService({
        version: "nginx 1.18.0",
        routes: [
          {
            method: "POST",
            path: "/login",
            handle: (req) =>
              req.form.user === "admin" && req.form.pass === "admin"
                ? { status: 200, headers: {}, body: "OK" }
                : { status: 401, headers: {}, body: "Unauthorized" },
          },
        ],
      }),
    ],
    accounts: [],
  };
  return { hosts: [attacker, target], attacker, clock };
}

export function makeSession(world: World = makeTestWorld(), opts: { shouldStop?: () => boolean } = {}): ShellSession {
  // Session stricte (P7-R18) : une commande qui lirait une identité hors de son shell fait échouer le test.
  return new ShellSession({ world, events: new EventLog(), registry: createDefaultRegistry(), shouldStop: opts.shouldStop, strictBinding: true });
}

/** Clé privée factice (contenu fixe : aucune cryptographie, la clé publique en est dérivée). */
export const TEST_PRIVATE_KEY = [
  "-----BEGIN OPENSSH PRIVATE KEY-----",
  "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW",
  "Q1NTE5AAAAIEN5YmVyTGFiVGVzdEtleUZvckRlcGxveVVzZXIAAAAAAAAAAAAAAAAAAAAA",
  "-----END OPENSSH PRIVATE KEY-----",
  "",
].join("\n");

/**
 * Réseau pour les tests SSH : `web01` (10.10.0.10, mots de passe acceptés, clé autorisée pour `deploy`),
 * `db01` (10.10.0.20, joignable depuis web01 aussi), `vault` (10.10.0.30, `PasswordAuthentication no`).
 * `authorizedKey` : ligne d'`authorized_keys` correspondant à `TEST_PRIVATE_KEY`.
 */
export function makeSshWorld(authorizedKey: string, clock: () => Date = () => new Date("2026-12-08T13:32:00Z")): World {
  const base = makeTestWorld(clock);
  const attacker = base.attacker;
  attacker.vfs.mkdirp("/home/recrue/loot");
  attacker.vfs.write("/home/recrue/loot/id_ed25519", TEST_PRIVATE_KEY);
  const ssh = { port: 22, protocol: "tcp" as const, name: "ssh", version: "OpenSSH 8.9p1 Ubuntu 3ubuntu0.10 (Ubuntu Linux; protocol 2.0)" };
  const web01 = {
    ip: "10.10.0.10",
    hostname: "web01.test.local",
    os: "Ubuntu 22.04",
    up: true,
    vfs: Vfs.fromRecord({
      "/etc/ssh/sshd_config": "# Configuration de test\nPort 22\nPasswordAuthentication yes\nKbdInteractiveAuthentication no\n",
      "/home/admin/notes.txt": "mot de passe de db01 : Db01-pass\n",
      "/home/deploy/.ssh/authorized_keys": `${authorizedKey} deploy@ci\n`,
      "/root/flag.txt": "CYBERLAB{root}\n",
    }),
    services: [ssh, base.hosts[1].services[1]],
    accounts: [
      { user: "admin", password: "S3cret!" },
      { user: "deploy", password: "jamais-utilise-9f2" },
      { user: "root", password: "toor" },
    ],
  };
  const db01 = {
    ip: "10.10.0.20",
    hostname: "db01.test.local",
    os: "Ubuntu 20.04",
    up: true,
    vfs: Vfs.fromRecord({ "/home/dba/backup.sql": "-- sauvegarde\n" }),
    services: [ssh],
    accounts: [{ user: "dba", password: "Db01-pass" }],
  };
  const vault = {
    ip: "10.10.0.30",
    hostname: "vault.test.local",
    os: "Ubuntu 22.04",
    up: true,
    vfs: Vfs.fromRecord({ "/etc/ssh/sshd_config": "PasswordAuthentication no\n" }),
    services: [ssh],
    accounts: [{ user: "admin", password: "S3cret!" }],
  };
  return { hosts: [attacker, web01, db01, vault], attacker, clock };
}

/** Contenu de 412 octets (taille de l'exemple de listing FTP). */
export const FTP_NOTES = "Rappel : changer le mot de passe du serveur.".padEnd(411, ".") + "\n";

/**
 * Monde pour les tests FTP : `ftp01` (10.10.0.40, vsftpd), configuration `conf` (absente si `null`),
 * compte local `admin`, un fichier hors de `/srv/ftp`.
 */
export function makeFtpWorld(conf: string | null = "anonymous_enable=YES\n", clock: () => Date = () => new Date("2026-12-08T13:32:00Z")): World {
  const base = makeTestWorld(clock);
  const files: Record<string, string> = {
    "/srv/ftp/notes.txt": FTP_NOTES,
    "/srv/ftp/pub/readme.txt": "Bienvenue\n",
    "/srv/ftp/.cache": "cache\n",
    "/etc/secret.conf": "hors racine\n",
    "/home/admin/perso.txt": "perso\n",
  };
  if (conf !== null) files["/etc/vsftpd.conf"] = conf;
  const ftp01 = {
    ip: "10.10.0.40",
    hostname: "ftp01.test.local",
    os: "Ubuntu 22.04",
    up: true,
    vfs: Vfs.fromRecord(files),
    services: [{ port: 21, protocol: "tcp" as const, name: "ftp", version: "vsftpd 3.0.5" }],
    accounts: [
      { user: "admin", password: "S3cret!" },
      { user: "root", password: "toor" },
    ],
  };
  base.hosts.push(ftp01);
  return base;
}

/**
 * Droits et comptes : machine du joueur (horloge fixe, 10 décembre 2026 à 12:00) avec un deuxième compte
 * `admin` (mot de passe `Adm1n-pw`), un secret d'admin en 0600 dans un dossier lisible par tous
 * (`/srv/partage/secret.txt`, à côté de `public.txt`), un dossier privé d'admin (`/srv/prive`, 0700) et un
 * fichier de root de 1234 octets (`/srv/f`). `sudoers` remplace `/etc/sudoers` s'il est donné ; `clock` : horloge du monde.
 */
export function makeAccountsSession(sudoers?: string, clock: () => Date = () => new Date("2026-12-10T12:00:00Z")): ShellSession {
  const world = makeTestWorld(clock);
  const kali = world.attacker;
  kali.accounts.push({ user: "admin", password: "Adm1n-pw" });
  for (const d of ["/home/admin", "/srv/partage", "/srv/prive"]) kali.vfs.mkdirp(d);
  kali.vfs.write("/home/admin/notes.txt", "notes d'admin\n");
  kali.vfs.write("/srv/partage/secret.txt", "motif confidentiel\n");
  kali.vfs.write("/srv/partage/public.txt", "motif public\n");
  kali.vfs.write("/srv/prive/f", "x");
  kali.vfs.write("/srv/f", "x".repeat(1234));
  if (sudoers !== undefined) {
    kali.vfs.mkdirp("/etc");
    kali.vfs.write("/etc/sudoers", sudoers);
  }
  const s = makeSession(world);
  const admin = credFor(kali, "admin")!;
  kali.vfs.setAttrs("/srv/partage/secret.txt", { owner: admin.uid, group: admin.gid, mode: 0o600 });
  kali.vfs.setAttrs("/srv/prive", { owner: admin.uid, group: admin.gid, mode: 0o700 });
  return s;
}
