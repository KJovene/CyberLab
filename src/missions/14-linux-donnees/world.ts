import { digest } from "../../engine/commands/hash";
import { createHttpService } from "../../engine/services/http";
import type { Host, World } from "../../engine/world/types";
import { Vfs } from "../../engine/world/vfs";
import { installPrograms } from "../shared/linuxSystem";
import {
  CORRUPTED,
  DEPOT_DIR,
  DEPOT_HOST,
  DEPOT_IP,
  DOWNLOADS,
  EXPORT_PATH,

  HOST_IP,
  HOSTNAME,
  LIST_PATH,
  NAS_DIR,
  PACKAGE,
  REPORT_PATH,
  SUMS_NAME,
  TICKET_PATH,
  TICKET_TXT,
  UPDATED,
} from "./content";

const TITLES: Record<string, string> = {
  "note-de-calcul.pdf": "Note de calcul des structures",
  "plan-fondations.pdf": "Plan des fondations",
  "plan-rdc.pdf": "Plan du rez-de-chaussée",
  "plan-etage.pdf": "Plan de l'étage",
  "coupe-aa.pdf": "Coupe AA",
  "details-ferraillage.pdf": "Détails de ferraillage",
};

/** Un plan (PDF factice, en texte) : en-tête, quelques objets, fin de fichier. Contenu fixe, sans hasard. */
function pdf(name: string, indice: "B" | "C"): string {
  const title = TITLES[name];
  const lines = ["%PDF-1.7", `% Structura - Résidence des Tilleuls - ${title} - indice ${indice}`];
  for (let i = 1; i <= 24; i++) {
    lines.push(`${i} 0 obj << /Type /Page /Titre (${title}) /Feuille ${i} /Echelle (1/50) /Cote ${(i * 137 + name.length * 11) % 997} >> endobj`);
  }
  lines.push("trailer << /Root 1 0 R >>", "%%EOF");
  return `${lines.join("\n")}\n`;
}

function ifc(indice: "B" | "C"): string {
  const lines = ["ISO-10303-21;", "HEADER;", `FILE_DESCRIPTION(('Résidence des Tilleuls - maquette structure - indice ${indice}'),'2;1');`, "ENDSEC;", "DATA;"];
  const walls = indice === "C" ? 30 : 28;
  for (let i = 1; i <= walls; i++) lines.push(`#${100 + i}=IFCWALL('mur-${i}',$,'Voile ${i}',$,$,#${10 + (i % 7)},$,$);`);
  lines.push("ENDSEC;", "END-ISO-10303-21;");
  return `${lines.join("\n")}\n`;
}

function readme(indice: "B" | "C"): string {
  if (indice === "B") return "Structura - Résidence des Tilleuls - livraison indice B\n\nPremière diffusion des plans de structure.\n";
  return `Structura - Résidence des Tilleuls - livraison indice C

Fichiers mis à jour depuis l'indice B :
${UPDATED.filter((n) => n !== "lisez-moi.txt").map((n) => `  - ${n}`).join("\n")}
Les autres fichiers sont inchangés.

Vérifiez les fichiers avec la liste d'empreintes ${SUMS_NAME} avant diffusion.
`;
}

/** Contenu intact d'un fichier de la livraison, à l'indice donné. */
function packageFile(name: string, indice: "B" | "C"): string {
  // Un fichier inchangé entre les indices a le même contenu (indice C pour tous).
  const at = UPDATED.includes(name) ? indice : "C";
  if (name === "lisez-moi.txt") return readme(at);
  if (name === "maquette.ifc") return ifc(at);
  return pdf(name, at);
}

/** Contenu intact de chaque fichier de la livraison (celui du dépôt, dont l'empreinte est dans la liste). */
export const INTACT: Record<string, string> = Object.fromEntries(PACKAGE.map((name) => [name, packageFile(name, "C")]));

/** Le fichier abîmé : un seul caractère changé au milieu (même taille : seule l'empreinte le voit). */
function corrupt(text: string): string {
  const at = Math.floor(text.length / 2);
  const c = text[at];
  return text.slice(0, at) + (c === "7" ? "3" : "7") + text.slice(at + 1);
}

function sums(indice: "B" | "C"): string {
  return PACKAGE.map((name) => `${digest("sha256", packageFile(name, indice))}  ${name}\n`).join("");
}

const PRENOMS = ["Jean", "Anne", "Louis", "Claire", "Paul", "Julie", "Hugo", "Emma", "Marc", "Léa", "Noé", "Inès", "Théo", "Chloé", "Lucas", "Manon"];
const NOMS = ["Dupont", "Garnier", "Leroy", "Moreau", "Faure", "Blanc", "Roussel", "Perrin", "Chevalier", "Mercier", "Bonnet", "Girard"];
const VILLES = ["Lyon", "Annecy", "Grenoble", "Chambéry", "Valence"];
const DOMAINES = ["example.com", "example.org", "example.net"];

/** Sans accents, pour les adresses. */
const ascii = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

interface Client {
  id: number;
  nom: string;
  prenom: string;
  email: string;
  ville: string;
  lettre: "oui" | "non";
}

/**
 * Export du logiciel de facturation (≈ 140 lignes, contenu fixe, sans hasard) : des clients, dont certains
 * reviennent pour un second projet avec leur adresse écrite autrement (majuscules, « mailto: » collé devant).
 */
function clients(): Client[] {
  const list: Client[] = [];
  let id = 1;
  for (let i = 0; i < 120; i++) {
    const prenom = PRENOMS[i % PRENOMS.length];
    const nom = NOMS[(i * 5 + Math.floor(i / PRENOMS.length)) % NOMS.length];
    const base = `${ascii(prenom).toLowerCase()}.${ascii(nom).toLowerCase()}${i >= 96 ? i - 95 : ""}@${DOMAINES[i % DOMAINES.length]}`;
    const shown = i % 4 === 1 ? base.replace(/^(.)/, (c) => c.toUpperCase()).replace(/\.(.)/, (_m, c: string) => `.${c.toUpperCase()}`) : base;
    const lettre = i % 3 === 2 ? "non" : "oui";
    list.push({ id: id++, nom, prenom, email: i % 9 === 4 ? `mailto:${shown}` : shown, ville: VILLES[i % VILLES.length], lettre });
  }
  // Second projet de certains clients : même personne, adresse écrite autrement.
  for (let i = 0; i < 120; i += 6) {
    const c = list[i];
    const bare = c.email.replace(/^mailto:/, "");
    list.push({ ...c, id: id++, email: i % 12 === 0 ? bare.toUpperCase() : `mailto:${bare}` });
  }
  return list;
}

const CLIENTS = clients();

function exportCsv(): string {
  return `id;nom;prenom;email;ville;lettre_info\n${CLIENTS.map((c) => `${c.id};${c.nom};${c.prenom};${c.email};${c.ville};${c.lettre}`).join("\n")}\n`;
}

/** Liste de diffusion attendue : adresses des clients d'accord, sans « mailto: », en minuscules, sans doublon. */
export const EXPECTED_LIST = [...new Set(CLIENTS.filter((c) => c.lettre === "oui").map((c) => c.email.replace(/^mailto:/, "").toLowerCase()))].sort();

/**
 * Liste de diffusion juste : exactement les adresses attendues, une par ligne, chacune une seule fois (l'ordre
 * est libre ; lignes vides de fin ignorées).
 */
export function listIsCorrect(content: string): boolean {
  const lines = content.split("\n");
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length !== EXPECTED_LIST.length) return false;
  const seen = new Set(lines);
  return seen.size === lines.length && EXPECTED_LIST.every((e) => seen.has(e));
}

/** Statut de chaque fichier d'un compte rendu de `sha256sum -c` (`null` : un fichier y figure deux fois). */
function reportStatus(content: string): Map<string, string> | null {
  const status = new Map<string, string>();
  for (const line of content.split("\n")) {
    const m = /^(.+): (OK|FAILED)$/.exec(line);
    if (!m) continue;
    if (status.has(m[1])) return null;
    status.set(m[1], m[2]);
  }
  return status;
}

/**
 * Compte rendu de `sha256sum -c` de la livraison reçue : chaque fichier une fois, « OK » pour tous sauf le fichier
 * abîmé, « FAILED ». Les autres lignes (avertissement de fin, si la sortie d'erreur a été enregistrée aussi) sont
 * ignorées. Il compte toujours : il montre le fichier abîmé.
 */
export function reportShowsDamage(content: string): boolean {
  const status = reportStatus(content);
  return status !== null && status.size === PACKAGE.length && PACKAGE.every((name) => status.get(name) === (name === CORRUPTED ? "FAILED" : "OK"));
}

/**
 * Compte rendu tout « OK » (vérification refaite après la réparation) : il ne compte que si la livraison est
 * réellement intacte à ce moment (la mission le juge ; une liste d'empreintes recopiée de l'indice B donnerait
 * aussi tout « OK » sur des fichiers périmés).
 */
export function reportAllOk(content: string): boolean {
  const status = reportStatus(content);
  return status !== null && status.size === PACKAGE.length && PACKAGE.every((name) => status.get(name) === "OK");
}

function depotService() {
  const files: Record<string, string> = { ...INTACT, [SUMS_NAME]: sums("C") };
  const index = `Index of ${DEPOT_DIR}\n\n${Object.keys(files)
    .map((name) => `${name.padEnd(28)}${String(new TextEncoder().encode(files[name]).length).padStart(8)}`)
    .join("\n")}\n`;
  const text = (body: string) => () => ({ status: 200, headers: { "Content-Type": "text/plain; charset=UTF-8" }, body });
  return createHttpService({
    version: "nginx 1.22.1",
    routes: [
      { method: "GET", path: DEPOT_DIR, handle: text(index) },
      ...Object.entries(files).map(([name, body]) => ({ method: "GET", path: `${DEPOT_DIR}${name}`, handle: text(body) })),
    ],
  });
}

/**
 * Poste d'administration d'Atelier Lumen : la machine du joueur, avec la livraison téléchargée (un fichier
 * abîmé), la sauvegarde de l'indice B sur le NAS (monté dans /mnt/nas) et l'export des clients. Le dépôt du
 * bureau d'études est une autre machine (HTTP).
 */
export function createDonneesWorld(clock: () => Date): World {
  const now = clock().getTime();
  const DAY = 86_400_000;
  const record: Record<string, string> = {
    [TICKET_PATH]: TICKET_TXT,
    [`${DOWNLOADS}/${SUMS_NAME}`]: sums("C"),
    [EXPORT_PATH]: exportCsv(),
    [`${NAS_DIR}/${SUMS_NAME}`]: sums("B"),
  };
  for (const name of PACKAGE) {
    record[`${DOWNLOADS}/${name}`] = name === CORRUPTED ? corrupt(packageFile(name, "C")) : packageFile(name, "C");
    record[`${NAS_DIR}/${name}`] = packageFile(name, "B");
  }
  const vfs = Vfs.fromRecord(record, ["/home/sophie"]);
  for (const path of vfs.tree(NAS_DIR)) vfs.setAttrs(path, { mtime: new Date(now - 41 * DAY) });
  for (const path of vfs.tree(DOWNLOADS)) vfs.setAttrs(path, { mtime: new Date(now - 50 * 60_000) });
  vfs.setAttrs(EXPORT_PATH, { mtime: new Date(now - 2 * DAY) });
  installPrograms(vfs, new Date(now - 120 * DAY));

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
    // Chaque fichier de la livraison est surveillé : redevenu intact (« intact ») ou abîmé à son tour (« abime » :
    // écrasé par sa version de l'indice B, supprimé…). Ils sont vérifiés avant les comptes rendus : un compte rendu
    // écrit sur la même ligne qu'une réparation la voit déjà.
    watches: [
      ...PACKAGE.flatMap((name) => [
        { path: `${DOWNLOADS}/${name}`, check: "intact", test: (content: string) => content === INTACT[name] },
        { path: `${DOWNLOADS}/${name}`, check: "abime", test: (content: string) => content !== INTACT[name], absent: true },
      ]),
      { path: REPORT_PATH, check: "verification", test: reportShowsDamage },
      { path: REPORT_PATH, check: "verification-ok", test: reportAllOk },
      { path: LIST_PATH, check: "liste", test: listIsCorrect },
    ],
  };
  const depot: Host = {
    ip: DEPOT_IP,
    hostname: DEPOT_HOST,
    os: "Debian GNU/Linux 12 (bookworm)",
    up: true,
    vfs: Vfs.fromRecord({}),
    services: [depotService()],
    accounts: [],
  };
  return { hosts: [host, depot], attacker: host, clock };
}
