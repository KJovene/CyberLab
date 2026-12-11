import { createHttpService } from "../../engine/services/http";
import { canExec, canRead, canWrite, modeString, type Cred } from "../../engine/world/perm";
import type { Host, Service, World } from "../../engine/world/types";
import { credFor, groupName, userDb, userName } from "../../engine/world/users";
import { Vfs, type NodeInfo } from "../../engine/world/vfs";
import {
  APP_CONF,
  APP_CONF_PATH,
  APP_DIR,
  BACKUP_SCRIPT,
  CRONTAB,
  FLAG,
  HOST_IP,
  HOSTNAME,
  PLAYER_PASSWORD,
  SCRIPT_DIR,
  SCRIPT_PATH,
  SECRETS_ENV,
  SECRETS_PATH,
  SERVICE_USER,
  SUDOERS,
  SUPERVISION_PORT,
  TICKET_PATH,
  TICKET_TXT,
} from "./content";

/** Comptes du serveur (uid imposés : le monde les fixe avant la préparation). */
const UID = { recrue: 1000, lea: 1001, marc: 1002, appli: 997 };

/** Dossiers parents de `path` (sans lui), de la racine au plus proche. */
function parents(path: string): string[] {
  const segs = path.split("/").filter(Boolean);
  return segs.slice(0, -1).map((_, i) => `/${segs.slice(0, i + 1).join("/")}`);
}

/** `cred` atteint le nœud (droit x sur chaque dossier parent), puis `test` sur le nœud lui-même. */
function reaches(host: Host, path: string, cred: Cred, test: (info: NodeInfo, cred: Cred) => boolean): boolean {
  for (const dir of parents(path)) {
    const d = host.vfs.stat(dir);
    if (!d || !canExec(d, cred)) return false;
  }
  const info = host.vfs.stat(path);
  return info !== null && test(info, cred);
}

/** Comptes du serveur (root excepté), d'après /etc/passwd, avec leur identité. */
function accounts(host: Host): Cred[] {
  return userDb(host)
    .users.filter((u) => u.uid !== 0)
    .map((u) => credFor(host, u.name))
    .filter((c): c is Cred => c !== null);
}

/** Description d'un nœud comme ls -l : « -rw-r--r-- lea lea ». */
function lsLike(host: Host, path: string): string {
  const info = host.vfs.lstat(path);
  if (!info) return "introuvable";
  const type = info.kind === "dir" ? "d" : info.kind === "symlink" ? "l" : "-";
  return `${modeString(type, info.mode)} ${userName(host, info.owner)} ${groupName(host, info.group)}`;
}

/** Noms des comptes concernés, ou « tous les comptes » quand les autres ont le droit. */
function who(names: string[], all: number): string {
  return names.length >= all ? "tous les comptes du serveur" : names.join(", ");
}

type Check = { ok: boolean; title: string; detail: string[] };

/**
 * Contrôles de la supervision, relus à chaque visite de la page (état réel du serveur) : le fichier de
 * secrets n'est lisible que par appli (et root), appli le lit toujours ; le script de sauvegarde
 * appartient à root, personne d'autre ne peut le modifier (ni le remplacer dans son dossier), et il reste
 * exécutable.
 */
export function supervisionChecks(host: Host): Check[] {
  const users = accounts(host);
  const service = users.find((c) => c.user === SERVICE_USER);
  const checks: Check[] = [];

  if (host.vfs.stat(SECRETS_PATH)?.kind !== "file") {
    checks.push({ ok: false, title: SECRETS_PATH, detail: ["fichier introuvable : la facturation ne peut plus démarrer"] });
  } else {
    const readers = users.filter((c) => c.user !== SERVICE_USER && reaches(host, SECRETS_PATH, c, canRead)).map((c) => c.user);
    checks.push(
      readers.length === 0
        ? { ok: true, title: SECRETS_PATH, detail: [`lisible par le service ${SERVICE_USER} seulement (${lsLike(host, SECRETS_PATH)})`] }
        : {
            ok: false,
            title: SECRETS_PATH,
            detail: [
              `lisible par ${who(readers, users.length - 1)} (${lsLike(host, SECRETS_PATH)})`,
              `attendu : lisible par le compte du service « ${SERVICE_USER} » seulement`,
            ],
          },
    );
    const serviceReads = service !== undefined && reaches(host, SECRETS_PATH, service, canRead);
    checks.push(
      serviceReads
        ? { ok: true, title: `service ${SERVICE_USER}`, detail: ["lit ses secrets : la facturation fonctionne"] }
        : { ok: false, title: `service ${SERVICE_USER}`, detail: [`ne peut plus lire ${SECRETS_PATH} : la facturation est en panne`] },
    );
  }

  const script = host.vfs.stat(SCRIPT_PATH);
  if (script?.kind !== "file") {
    checks.push({ ok: false, title: SCRIPT_PATH, detail: ["fichier introuvable : la sauvegarde de cette nuit échouera"] });
  } else {
    const problems: string[] = [];
    if (script.owner !== 0) problems.push(`appartient à ${userName(host, script.owner)} au lieu de root`);
    const writers = users.filter((c) => reaches(host, SCRIPT_PATH, c, canWrite)).map((c) => c.user);
    if (writers.length > 0) problems.push(`modifiable par ${who(writers, users.length)} (${lsLike(host, SCRIPT_PATH)})`);
    const replacers = users.filter((c) => reaches(host, SCRIPT_DIR, c, canWrite)).map((c) => c.user);
    if (replacers.length > 0) problems.push(`son dossier ${SCRIPT_DIR} est modifiable par ${who(replacers, users.length)} (${lsLike(host, SCRIPT_DIR)})`);
    if ((script.mode & 0o111) === 0) problems.push("n'est plus exécutable : la sauvegarde de cette nuit échouera");
    checks.push(
      problems.length === 0
        ? { ok: true, title: SCRIPT_PATH, detail: [`modifiable par root seulement, exécutable (${lsLike(host, SCRIPT_PATH)})`] }
        : { ok: false, title: SCRIPT_PATH, detail: [...problems, "ce script est lancé chaque nuit par root (/etc/crontab)"] },
    );
  }
  return checks;
}

/** Page d'état (texte brut) : les contrôles, puis le code de clôture quand tout est au vert. */
export function supervisionPage(host: Host): string {
  const checks = supervisionChecks(host);
  const alerts = checks.filter((c) => !c.ok).length;
  const lines = [`Supervision Atelier Lumen - ${HOSTNAME}`, "========================================", "Contrôle des fichiers sensibles", ""];
  for (const c of checks) {
    const tag = c.ok ? "[OK]      " : "[CRITIQUE]";
    lines.push(`${tag} ${c.title}`);
    for (const d of c.detail) lines.push(`           ${d}`);
  }
  lines.push("");
  if (alerts === 0) {
    lines.push("État : tous les contrôles sont au vert.");
    lines.push(`Code de clôture du ticket : ${FLAG}`);
  } else {
    lines.push(`État : ${alerts} alerte${alerts > 1 ? "s" : ""} critique${alerts > 1 ? "s" : ""}.`);
    lines.push("Code de clôture indisponible tant qu'une alerte reste ouverte.");
  }
  return `${lines.join("\n")}\n`;
}

function supervisionService(): Service {
  const http = createHttpService({
    port: SUPERVISION_PORT,
    version: "supervision-lumen 1.4",
    serverHeader: "supervision-lumen/1.4",
    routes: [
      {
        method: "GET",
        path: "/",
        handle: (_req, ctx) => ({ status: 200, headers: { "Content-Type": "text/plain; charset=UTF-8" }, body: supervisionPage(ctx.host) }),
      },
    ],
  });
  // Unité systemd « supervision » (systemctl status supervision, ss -tlnp).
  return { ...http, name: "supervision" };
}

/**
 * Serveur de fichiers d'Atelier Lumen : la machine du joueur, qui n'est pas dans le groupe sudo mais
 * dispose d'une délégation (chmod, chown, chgrp en root ; cat en appli). Le fichier de secrets appartient
 * à Léa et se lit par tous ; le script de sauvegarde de root est modifiable par tous.
 */
export function createDroitsWorld(clock: () => Date): World {
  const now = clock().getTime();
  const vfs = Vfs.fromRecord(
    {
      [TICKET_PATH]: TICKET_TXT,
      [SECRETS_PATH]: SECRETS_ENV,
      [APP_CONF_PATH]: APP_CONF,
      [SCRIPT_PATH]: BACKUP_SCRIPT,
      "/etc/crontab": CRONTAB,
      "/etc/sudoers": SUDOERS,
      "/srv/partage/plans/maison-dupont.txt": "Plans de la maison Dupont, version 3.\n",
      "/srv/partage/administratif/planning.txt": "Planning des chantiers de décembre.\n",
      "/home/lea/notes.txt": "Installation de la facturation : fait, il ne reste qu'à la tester.\n",
    },
    ["/home/marc", "/var/backups"],
  );
  const DAY = 86_400_000;
  vfs.setAttrs("/etc/sudoers", { mode: 0o440 });
  vfs.setAttrs(APP_DIR, { owner: UID.appli, group: UID.appli, mode: 0o755 });
  vfs.setAttrs(`${APP_DIR}/config`, { owner: UID.appli, group: UID.appli, mode: 0o755 });
  vfs.setAttrs(APP_CONF_PATH, { owner: UID.appli, group: UID.appli, mode: 0o644, mtime: new Date(now - 15 * 3_600_000) });
  // Léa a déposé les secrets elle-même : ils sont à elle, et lisibles par tous.
  vfs.setAttrs(SECRETS_PATH, { owner: UID.lea, group: UID.lea, mode: 0o644, mtime: new Date(now - 14 * 3_600_000) });
  vfs.setAttrs(SCRIPT_PATH, { mode: 0o777, mtime: new Date(now - 200 * DAY) });
  vfs.setAttrs("/srv/partage", { mode: 0o2775 });

  const host: Host = {
    ip: HOST_IP,
    hostname: HOSTNAME,
    os: "Debian GNU/Linux 12 (bookworm)",
    up: true,
    vfs,
    services: [{ port: 22, protocol: "tcp", name: "ssh", version: "OpenSSH 9.2p1 Debian 2+deb12u3 (protocol 2.0)" }, supervisionService()],
    accounts: [
      { user: "recrue", password: PLAYER_PASSWORD, uid: UID.recrue, gid: UID.recrue, groups: ["equipe"] },
      { user: "lea", password: "Lea-Compta-Fontaine-7", uid: UID.lea, gid: UID.lea, groups: ["equipe"] },
      { user: "marc", password: "Marc-Atelier-2026", uid: UID.marc, gid: UID.marc, groups: ["equipe"] },
      { user: SERVICE_USER, password: "", uid: UID.appli, gid: UID.appli, home: APP_DIR, shell: "/usr/sbin/nologin" },
    ],
  };
  return { hosts: [host], attacker: host, clock };
}
