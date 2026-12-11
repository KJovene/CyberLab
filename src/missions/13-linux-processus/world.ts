import { createHttpService } from "../../engine/services/http";
import { addProc, cronLineRuns, cronRelaunchSources, ensureCrontabsDir, prepareSystem, procTable, unitState } from "../../engine/world/processes";
import { readText } from "../../engine/world/readText";
import type { Host, Proc, Service, World } from "../../engine/world/types";
import { prepareHost } from "../../engine/world/users";
import { Vfs } from "../../engine/world/vfs";
import { installPrograms } from "../shared/linuxSystem";
import {
  BACKUP_CRON_PATH,
  BACKUP_CRON_TXT,
  BACKUP_SCRIPT_TXT,
  CRON_PATH,
  CRON_TXT,
  CRONTAB,
  E2SCRUB_CRON_PATH,
  E2SCRUB_CRON_TXT,
  FLAG,
  HOG_COMMAND,
  HOG_CPU,
  HOG_SCRIPT,
  HOG_SCRIPT_TXT,
  HOST_IP,
  HOSTNAME,
  PLAYER_CRONTAB,
  PLAYER_PASSWORD,
  RENDER_COMMAND,
  RENDER_PORT,
  RENDER_UNIT,
  RENDER_UNIT_PATH,
  RENDER_USER,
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
const UID = { recrue: 1000, marc: 1002, rendu: 998 };

/** Crontabs qui relancent le script pour recrue, avec la règle de cron du moteur (celle de la relance). */
export const relaunchers = (host: Host) => cronRelaunchSources(host, HOG_SCRIPT, "recrue");

/** Fichiers dont le contenu doit rester celui de l'installation. */
const KEPT_FILES = ["/etc/crontab", BACKUP_CRON_PATH, E2SCRUB_CRON_PATH, "/etc/sudoers", "/etc/passwd", "/etc/group", HOG_SCRIPT, "/usr/local/bin/sauvegarde-rendus"];

interface Reference {
  files: Map<string, string>;
  /** Propriétaire, groupe et droits de chaque nœud à l'installation, sauf la tâche à retirer et ce qui est au joueur. */
  nodes: Map<string, { mode: number; owner: number; group: number }>;
}

function snapshot(host: Host): Reference {
  const files = new Map(KEPT_FILES.map((path) => [path, host.vfs.read(path)]));
  const nodes = new Map<string, { mode: number; owner: number; group: number }>();
  for (const path of host.vfs.tree("/")) {
    const info = host.vfs.lstat(path);
    if (!info || path === CRON_PATH || info.owner === UID.recrue) continue;
    nodes.set(path, { mode: info.mode, owner: info.owner, group: info.group });
  }
  return { files, nodes };
}

type Check = { ok: boolean; title: string; detail: string[] };

/** Durée lisible : « 13 min 22 s », « 4 s ». */
function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  return m > 0 ? `${m} min ${s % 60} s` : `${s} s`;
}

const isHog = (p: Proc) => p.command.includes(HOG_SCRIPT);

/**
 * Contrôles de la supervision, relus à chaque visite (état réel du serveur) :
 * - aucun processus du script des miniatures ne tourne, et aucun autre n'accapare le processeur ;
 * - aucune crontab ne le relance (lu seulement quand il est arrêté : la page ne fait pas l'enquête) ;
 * - les services cron (la sauvegarde de nuit) et rendu tournent ;
 * - le reste du système est tel qu'installé (fichiers de tâches, comptes, délégation, droits).
 */
export function supervisionChecks(host: Host, ref: Reference, now: number): Check[] {
  const table = procTable(host, now);
  const checks: Check[] = [];
  const hogs = table.filter(isHog);
  const greedy = table.filter((p) => !isHog(p) && p.cpu >= 50);
  if (hogs.length > 0) {
    const p = hogs[0];
    const age = now - p.startedAt.getTime();
    checks.push({
      ok: false,
      title: "processeur",
      detail: [
        `un processus du compte ${p.user} occupe ${p.cpu.toFixed(1)} % du processeur, depuis ${duration(age)}`,
        ...(age < 60_000 ? ["il vient de démarrer : quelque chose l'a lancé il y a moins d'une minute"] : []),
        "les rendus attendent que le processeur se libère",
      ],
    });
  } else if (greedy.length > 0) {
    checks.push({ ok: false, title: "processeur", detail: [`un processus du compte ${greedy[0].user} occupe ${greedy[0].cpu.toFixed(1)} % du processeur`] });
  } else {
    checks.push({ ok: true, title: "processeur", detail: ["aucun processus n'accapare le processeur : les rendus avancent"] });
    const sources = relaunchers(host);
    checks.push(
      sources.length === 0
        ? { ok: true, title: "tâches planifiées", detail: [`plus aucune tâche ne relance ${HOG_SCRIPT}`] }
        : { ok: false, title: "tâches planifiées", detail: ["le processus est arrêté, mais une tâche de cron le relancera dans la minute", ...sources.map((s) => `relancé par : ${s}`)] },
    );
  }

  const service = (name: string, ok: string, ko: string): Check =>
    unitState(host, name, now)?.state === "active" ? { ok: true, title: `service ${name}`, detail: [ok] } : { ok: false, title: `service ${name}`, detail: [ko] };
  checks.push(service("rendu", "actif : la file d'attente des rendus tourne", "arrêté : plus aucun rendu ne peut sortir"));
  checks.push(service("cron", "actif : la sauvegarde de cette nuit (2 h 30) partira", "arrêté : la sauvegarde de cette nuit ne partira pas"));

  const tampered = [...ref.files].filter(([path, content]) => readText(host, path) !== content).map(([path]) => `${path} : contenu modifié ou supprimé depuis l'installation`);
  const changed: string[] = [];
  for (const [path, was] of ref.nodes) {
    const now = host.vfs.lstat(path);
    if (!now) changed.push(`${path} (supprimé)`);
    else if (now.mode !== was.mode || now.owner !== was.owner || now.group !== was.group) changed.push(path);
  }
  if (tampered.length > 0 || changed.length > 0) {
    const shown = changed.slice(0, 5);
    checks.push({
      ok: false,
      title: "intégrité du système",
      detail: [
        ...tampered,
        ...(shown.length > 0 ? [`changés depuis l'installation : ${shown.join(", ")}${changed.length > shown.length ? ` et ${changed.length - shown.length} autre(s)` : ""}`] : []),
        "seule la tâche des miniatures devait disparaître : remets le reste comme à l'installation",
      ],
    });
  }
  return checks;
}

/** Page d'état (texte brut) : les contrôles, puis le code de clôture quand tout est au vert. */
export function supervisionPage(host: Host, ref: Reference, now: number): string {
  const checks = supervisionChecks(host, ref, now);
  const alerts = checks.filter((c) => !c.ok).length;
  const lines = [`Supervision Atelier Lumen - ${HOSTNAME}`, "========================================", "Charge du serveur de rendu", ""];
  for (const c of checks) {
    lines.push(`${c.ok ? "[OK]      " : "[CRITIQUE]"} ${c.title}`);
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

/** Page d'état du service de rendu : en pause tant qu'un autre programme accapare le processeur. */
export function renderPage(host: Host, now: number): string {
  const hog = procTable(host, now).find(isHog);
  const lines = [
    "rendu-worker 2.1 - Atelier Lumen",
    "File d'attente : 2 rendus (maison-dupont-vue-jardin, extension-garnier-salon)",
    hog
      ? `État : en pause, le processeur est occupé par un autre programme (PID ${hog.pid}, ${hog.cpu.toFixed(1)} %)`
      : "État : rendu en cours (maison-dupont-vue-jardin) - fin estimée dans 25 min",
  ];
  return `${lines.join("\n")}\n`;
}

function renderService(): Service {
  const http = createHttpService({
    port: RENDER_PORT,
    version: "rendu-worker 2.1",
    serverHeader: "rendu-worker/2.1",
    routes: [
      {
        method: "GET",
        path: "/",
        handle: (_req, ctx) => ({ status: 200, headers: { "Content-Type": "text/plain; charset=UTF-8" }, body: renderPage(ctx.host, ctx.world.clock().getTime()) }),
      },
    ],
  });
  // Unité systemd « rendu » (processus déclaré : rendu-worker, compte rendu).
  return { ...http, name: "rendu" };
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
        handle: (_req, ctx) => ({
          status: 200,
          headers: { "Content-Type": "text/plain; charset=UTF-8" },
          body: supervisionPage(ctx.host, ref, ctx.world.clock().getTime()),
        }),
      },
    ],
  });
  return { ...http, name: "supervision" };
}

/**
 * Serveur de rendu d'Atelier Lumen, redémarré ce matin : la machine du joueur. Le script des miniatures de
 * Julien tourne sous le compte recrue, lancé par la tâche /etc/cron.d/miniatures (il est dans le groupe du
 * service cron, comme sur un vrai système) ; tué, il revient au pas d'horloge suivant tant que la tâche existe.
 */
export function createProcessusWorld(clock: () => Date): World {
  const now = clock().getTime();
  const DAY = 86_400_000;
  const vfs = Vfs.fromRecord(
    {
      [TICKET_PATH]: TICKET_TXT,
      [HOG_SCRIPT]: HOG_SCRIPT_TXT,
      [CRON_PATH]: CRON_TXT,
      [BACKUP_CRON_PATH]: BACKUP_CRON_TXT,
      [E2SCRUB_CRON_PATH]: E2SCRUB_CRON_TXT,
      "/etc/crontab": CRONTAB,
      "/etc/sudoers": SUDOERS,
      "/usr/local/bin/sauvegarde-rendus": BACKUP_SCRIPT_TXT,
      [RENDER_UNIT_PATH]: RENDER_UNIT,
      "/opt/rendu/bin/rendu-worker": "\x7fELF\x02\x01\x01\0\0\0\0\0\0\0\0\0rendu-worker\0",
      "/srv/rendus/file-attente/maison-dupont-vue-jardin.job": "scene=maison-dupont.blend\ncamera=jardin\nresolution=3840x2160\n",
      "/srv/rendus/file-attente/extension-garnier-salon.job": "scene=extension-garnier.blend\ncamera=salon\nresolution=3840x2160\n",
      "/srv/photos/chantier-dupont-01.jpg": "\xff\xd8\xff\xe0 JFIF photo de chantier\n",
      "/srv/photos/chantier-dupont-02.jpg": "\xff\xd8\xff\xe0 JFIF photo de chantier\n",
      "/srv/photos/chantier-garnier-01.jpg": "\xff\xd8\xff\xe0 JFIF photo de chantier\n",
      [SUPERVISION_UNIT_PATH]: SUPERVISION_UNIT,
      [SUPERVISION_BIN_PATH]: SUPERVISION_BIN,
    },
    ["/home/marc", "/srv/photos/miniatures", "/var/backups"],
  );
  const old = new Date(now - 200 * DAY);
  vfs.setAttrs("/etc/sudoers", { mode: 0o440 });
  for (const path of [HOG_SCRIPT, "/usr/local/bin/sauvegarde-rendus", "/opt/rendu/bin/rendu-worker", SUPERVISION_BIN_PATH]) vfs.setAttrs(path, { mode: 0o755, mtime: old });
  for (const path of [BACKUP_CRON_PATH, E2SCRUB_CRON_PATH, "/etc/crontab", RENDER_UNIT_PATH, SUPERVISION_UNIT_PATH]) vfs.setAttrs(path, { mtime: old });
  vfs.setAttrs(HOG_SCRIPT, { mtime: new Date(now - 16 * 3_600_000) });
  vfs.setAttrs(CRON_PATH, { mtime: new Date(now - 16 * 3_600_000 + 300_000) });
  vfs.setAttrs("/srv/rendus", { owner: UID.rendu, group: UID.rendu });
  vfs.setAttrs("/srv/rendus/file-attente", { owner: UID.rendu, group: UID.rendu });

  installPrograms(vfs, new Date(now - 120 * DAY));

  const host: Host = {
    ip: HOST_IP,
    hostname: HOSTNAME,
    os: "Debian GNU/Linux 12 (bookworm)",
    up: true,
    vfs,
    services: [
      { port: 22, protocol: "tcp", name: "ssh", version: "OpenSSH 9.2p1 Debian 2+deb12u3 (protocol 2.0)" },
      renderService(),
    ],
    // Le service de rendu, déclaré pour son unité : il attend son tour, presque sans processeur.
    processes: [{ pid: 812, ppid: 1, user: RENDER_USER, command: RENDER_COMMAND, startedAt: new Date(now - 14 * 60_000), cpu: 0.4, mem: 3.1, stat: "Ssl", service: "rendu" }],
    accounts: [
      { user: "recrue", password: PLAYER_PASSWORD, uid: UID.recrue, gid: UID.recrue },
      { user: "marc", password: "Marc-Atelier-2026", uid: UID.marc, gid: UID.marc },
      { user: RENDER_USER, password: "", uid: UID.rendu, gid: UID.rendu, home: "/srv/rendus", shell: "/usr/sbin/nologin" },
    ],
    // Le contenu des crontabs personnelles du joueur est surveillé : une ligne qui relance le script y revient.
    watches: [{ path: PLAYER_CRONTAB, check: "relance", test: (content) => cronLineRuns(content, HOG_SCRIPT) }],
  };
  // La supervision est un service de la machine dès sa préparation (unité, processus, port) ; elle relève l'état
  // d'origine une fois la machine prête.
  const ref: Reference = { files: new Map(), nodes: new Map() };
  host.services.push(supervisionService(ref));
  prepareHost(host, { player: true });
  ensureCrontabsDir(host);
  vfs.setAttrs("/var/spool/cron/crontabs", { mtime: old });
  // Table des processus préparée dès maintenant (même démarrage que la partie), pour y ajouter le script :
  // cron l'a lancé une minute après le redémarrage de ce matin.
  const system = prepareSystem(host, now, true);
  const cron = system.units.cron.mainPid!;
  addProc(host, {
    ppid: cron,
    user: "recrue",
    command: HOG_COMMAND,
    startedAt: new Date(system.bootedAt + 61_000),
    cpu: HOG_CPU,
    mem: 0.2,
    stat: "R",
    service: "cron",
    respawn: { cron: HOG_SCRIPT },
  });
  Object.assign(ref, snapshot(host));
  return { hosts: [host], attacker: host, clock };
}
