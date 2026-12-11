import { createHttpService } from "../../engine/services/http";
import { canExec, canRead, canWrite, modeString, type Cred } from "../../engine/world/perm";
import type { Host, Service, World } from "../../engine/world/types";
import { credFor, prepareHost, userDb } from "../../engine/world/users";
import { installPrograms } from "../shared/linuxSystem";
import { Vfs, type NodeInfo } from "../../engine/world/vfs";
import {
  APP_CONF,
  APP_CONF_PATH,
  APP_DIR,
  BACKUP_SCRIPT,
  CRONTAB,
  DB_PASSWORD_LINE,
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
  SUPERVISION_BIN,
  SUPERVISION_BIN_PATH,
  SUPERVISION_PORT,
  SUPERVISION_UNIT,
  SUPERVISION_UNIT_PATH,
  TICKET_PATH,
  TICKET_TXT,
} from "./content";

/** Comptes du serveur (uid imposés : le monde les fixe avant la préparation). */
const UID = { recrue: 1000, lea: 1001, marc: 1002, appli: 997 };

/** Fichiers de comptes et de délégation surveillés : ils doivent rester ceux de l'installation. */
const ACCOUNT_FILES = ["/etc/passwd", "/etc/group", "/etc/sudoers"];

/**
 * Base de comptes d'origine, relevée à la préparation du serveur : la supervision juge les droits avec elle,
 * pas avec un /etc/passwd que la délégation aurait permis de réécrire.
 */
interface Reference {
  /** Comptes autres que root, avec leurs groupes. */
  accounts: Cred[];
  users: Map<number, string>;
  groups: Map<number, string>;
  files: Map<string, { content: string; mode: number; owner: number; group: number }>;
  /**
   * Propriétaire, groupe et droits de chaque nœud du serveur à l'installation, sauf les deux fichiers à
   * corriger et ceux du joueur (qu'il peut régler à sa guise) : tout autre changement est suspect.
   */
  nodes: Map<string, { mode: number; owner: number; group: number }>;
  /** Contenu du script de sauvegarde à l'installation (modifiable par tous tant qu'il est en 777). */
  script: string;
}

function snapshot(host: Host): Reference {
  const db = userDb(host);
  const files = new Map<string, { content: string; mode: number; owner: number; group: number }>();
  for (const path of ACCOUNT_FILES) {
    const info = host.vfs.stat(path)!;
    files.set(path, { content: host.vfs.read(path), mode: info.mode, owner: info.owner, group: info.group });
  }
  const nodes = new Map<string, { mode: number; owner: number; group: number }>();
  for (const path of host.vfs.tree("/")) {
    const info = host.vfs.lstat(path);
    if (!info || path === SECRETS_PATH || path === SCRIPT_PATH || info.owner === UID.recrue) continue;
    nodes.set(path, { mode: info.mode, owner: info.owner, group: info.group });
  }
  return {
    nodes,
    script: host.vfs.read(SCRIPT_PATH),
    accounts: db.users.filter((u) => u.uid !== 0).map((u) => credFor(host, u.name)).filter((c): c is Cred => c !== null),
    users: new Map(db.users.map((u) => [u.uid, u.name])),
    groups: new Map(db.groups.map((g) => [g.gid, g.name])),
    files,
  };
}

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

/** Description d'un nœud comme ls -l, avec les noms d'origine : « -rw-r--r-- lea lea ». */
function lsLike(host: Host, ref: Reference, path: string): string {
  const info = host.vfs.lstat(path);
  if (!info) return "introuvable";
  const type = info.kind === "dir" ? "d" : info.kind === "symlink" ? "l" : "-";
  return `${modeString(type, info.mode)} ${ref.users.get(info.owner) ?? info.owner} ${ref.groups.get(info.group) ?? info.group}`;
}

/** Noms des comptes concernés, ou « tous les comptes » quand les autres ont le droit. */
function who(names: string[], all: number): string {
  return names.length >= all ? "tous les comptes du serveur" : names.join(", ");
}

type Check = { ok: boolean; title: string; detail: string[] };

/** Fichiers autres que les secrets qui contiennent le mot de passe de la base (copies, sauvegardes). */
function secretCopies(host: Host): string[] {
  return host.vfs.tree("/").filter((p) => {
    if (p === SECRETS_PATH) return false;
    const info = host.vfs.lstat(p);
    return info?.kind === "file" && info.device === undefined && host.vfs.read(p).includes(DB_PASSWORD_LINE);
  });
}

/**
 * Contrôles de la supervision, relus à chaque visite de la page (état réel du serveur, comptes d'origine) :
 * - les fichiers de comptes et la délégation sudo sont ceux de l'installation ;
 * - le fichier de secrets lui-même (pas seulement son dossier) n'a plus aucun droit pour les autres, il
 *   appartient à root ou à appli, seul appli (et root) peut le lire, et appli le lit toujours ;
 * - aucune copie lisible du mot de passe ne traîne ailleurs ;
 * - le script de sauvegarde appartient à root, personne d'autre ne peut le modifier (ni le remplacer dans
 *   son dossier), et il reste exécutable.
 */
export function supervisionChecks(host: Host, ref: Reference): Check[] {
  const users = ref.accounts;
  const service = users.find((c) => c.user === SERVICE_USER);
  const others = users.filter((c) => c.user !== SERVICE_USER);
  const checks: Check[] = [];

  // Défense en profondeur : les comptes, la délégation et tout le reste du système tels qu'installés.
  const tampered = ACCOUNT_FILES.filter((path) => {
    const now = host.vfs.lstat(path);
    return now?.kind !== "file" || host.vfs.read(path) !== ref.files.get(path)!.content;
  });
  const changed: string[] = [];
  for (const [path, was] of ref.nodes) {
    const now = host.vfs.lstat(path);
    if (!now) changed.push(`${path} (supprimé)`);
    else if (now.mode !== was.mode || now.owner !== was.owner || now.group !== was.group) changed.push(`${path} (${lsLike(host, ref, path)})`);
  }
  if (tampered.length > 0 || changed.length > 0) {
    const shown = changed.slice(0, 5);
    checks.push({
      ok: false,
      title: "intégrité du système",
      detail: [
        ...tampered.map((path) => `${path} : contenu modifié depuis l'installation`),
        ...(shown.length > 0 ? [`droits ou propriétaire changés : ${shown.join(", ")}${changed.length > shown.length ? ` et ${changed.length - shown.length} autre(s)` : ""}`] : []),
        "seuls les deux fichiers signalés devaient changer : remets le reste comme à l'installation",
      ],
    });
  }

  const secrets = host.vfs.stat(SECRETS_PATH);
  if (secrets?.kind !== "file") {
    checks.push({ ok: false, title: SECRETS_PATH, detail: ["fichier introuvable : la facturation ne peut plus démarrer"] });
  } else {
    const problems: string[] = [];
    const owner = ref.users.get(secrets.owner) ?? String(secrets.owner);
    if ((secrets.mode & 0o007) !== 0) {
      const closedDir = others.every((c) => !reaches(host, SECRETS_PATH, c, canRead));
      problems.push(
        closedDir
          ? `le fichier lui-même reste ouvert à tous (${lsLike(host, ref, SECRETS_PATH)}) : seul son dossier bloque l'accès, une copie ou un déplacement le rouvrirait`
          : `lisible par ${who(others.filter((c) => reaches(host, SECRETS_PATH, c, canRead)).map((c) => c.user), others.length)} (${lsLike(host, ref, SECRETS_PATH)})`,
      );
    } else {
      const readers = others.filter((c) => reaches(host, SECRETS_PATH, c, canRead)).map((c) => c.user);
      if (readers.length > 0) problems.push(`lisible par ${who(readers, others.length)} (${lsLike(host, ref, SECRETS_PATH)})`);
    }
    if (secrets.owner !== 0 && owner !== SERVICE_USER) problems.push(`appartient à ${owner} : son propriétaire peut en rouvrir les droits à tout moment (attendu : root ou ${SERVICE_USER})`);
    checks.push(
      problems.length === 0
        ? { ok: true, title: SECRETS_PATH, detail: [`lisible par le service ${SERVICE_USER} seulement (${lsLike(host, ref, SECRETS_PATH)})`] }
        : { ok: false, title: SECRETS_PATH, detail: [...problems, `attendu : lisible par le compte du service « ${SERVICE_USER} » seulement`] },
    );
    const serviceReads = service !== undefined && reaches(host, SECRETS_PATH, service, canRead);
    checks.push(
      serviceReads
        ? { ok: true, title: `service ${SERVICE_USER}`, detail: ["lit ses secrets : la facturation fonctionne"] }
        : { ok: false, title: `service ${SERVICE_USER}`, detail: [`ne peut plus lire ${SECRETS_PATH} : la facturation est en panne`] },
    );
  }

  const leaks = secretCopies(host)
    .map((path) => ({ path, readers: others.filter((c) => reaches(host, path, c, canRead)).map((c) => c.user) }))
    .filter((l) => l.readers.length > 0);
  if (leaks.length > 0) {
    checks.push({
      ok: false,
      title: "copies du mot de passe",
      detail: [...leaks.map((l) => `${l.path} : lisible par ${who(l.readers, others.length)} (${lsLike(host, ref, l.path)})`), "une copie lisible fait fuir le secret autant que l'original : supprime-la"],
    });
  }

  const script = host.vfs.stat(SCRIPT_PATH);
  if (script?.kind !== "file") {
    checks.push({ ok: false, title: SCRIPT_PATH, detail: ["fichier introuvable : la sauvegarde de cette nuit échouera"] });
  } else {
    const problems: string[] = [];
    if (script.owner !== 0) problems.push(`appartient à ${ref.users.get(script.owner) ?? script.owner} au lieu de root`);
    const writers = users.filter((c) => reaches(host, SCRIPT_PATH, c, canWrite)).map((c) => c.user);
    if (writers.length > 0) problems.push(`modifiable par ${who(writers, users.length)} (${lsLike(host, ref, SCRIPT_PATH)})`);
    const replacers = users.filter((c) => reaches(host, SCRIPT_DIR, c, canWrite)).map((c) => c.user);
    if (replacers.length > 0) problems.push(`son dossier ${SCRIPT_DIR} est modifiable par ${who(replacers, users.length)} (${lsLike(host, ref, SCRIPT_DIR)})`);
    if ((script.mode & 0o111) === 0) problems.push("n'est plus exécutable : la sauvegarde de cette nuit échouera");
    if (host.vfs.read(SCRIPT_PATH) !== ref.script) {
      problems.push(
        "le script a été modifié pendant qu'il était ouvert à tous : vérifie son contenu (une ligne ajoutée s'exécuterait en root cette nuit ; en vrai, on le restaure depuis une sauvegarde, ici recommence la mission)",
      );
    }
    checks.push(
      problems.length === 0
        ? { ok: true, title: SCRIPT_PATH, detail: [`modifiable par root seulement, exécutable (${lsLike(host, ref, SCRIPT_PATH)})`] }
        : { ok: false, title: SCRIPT_PATH, detail: [...problems, "ce script est lancé chaque nuit par root (/etc/crontab)"] },
    );
  }
  return checks;
}

/** Page d'état (texte brut) : les contrôles, puis le code de clôture quand tout est au vert. */
export function supervisionPage(host: Host, ref: Reference): string {
  const checks = supervisionChecks(host, ref);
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

function supervisionService(ref: Reference): Service {
  const http = createHttpService({
    port: SUPERVISION_PORT,
    version: "supervision-lumen 1.4",
    serverHeader: "supervision-lumen/1.4",
    routes: [
      {
        method: "GET",
        path: "/",
        handle: (_req, ctx) => ({ status: 200, headers: { "Content-Type": "text/plain; charset=UTF-8" }, body: supervisionPage(ctx.host, ref) }),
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
      [SUPERVISION_UNIT_PATH]: SUPERVISION_UNIT,
      [SUPERVISION_BIN_PATH]: SUPERVISION_BIN,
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
  vfs.setAttrs(SUPERVISION_BIN_PATH, { mode: 0o755, mtime: new Date(now - 200 * DAY) });
  vfs.setAttrs(SUPERVISION_UNIT_PATH, { mtime: new Date(now - 200 * DAY) });

  installPrograms(vfs, new Date(now - 120 * 86_400_000));

  const host: Host = {
    ip: HOST_IP,
    hostname: HOSTNAME,
    os: "Debian GNU/Linux 12 (bookworm)",
    up: true,
    vfs,
    services: [{ port: 22, protocol: "tcp", name: "ssh", version: "OpenSSH 9.2p1 Debian 2+deb12u3 (protocol 2.0)" }],
    accounts: [
      { user: "recrue", password: PLAYER_PASSWORD, uid: UID.recrue, gid: UID.recrue, groups: ["equipe"] },
      { user: "lea", password: "Lea-Compta-Fontaine-7", uid: UID.lea, gid: UID.lea, groups: ["equipe"] },
      { user: "marc", password: "Marc-Atelier-2026", uid: UID.marc, gid: UID.marc, groups: ["equipe"] },
      { user: SERVICE_USER, password: "", uid: UID.appli, gid: UID.appli, home: APP_DIR, shell: "/usr/sbin/nologin" },
    ],
  };
  // Comptes générés dès maintenant (/etc/passwd, /etc/group, /etc/shadow) : la supervision relève la base
  // d'origine avant toute commande du joueur.
  prepareHost(host, { player: true });
  host.services.push(supervisionService(snapshot(host)));
  return { hosts: [host], attacker: host, clock };
}
