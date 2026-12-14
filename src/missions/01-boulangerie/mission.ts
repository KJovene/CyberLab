import { EventLog, type GameEvent } from "../../engine/events/eventLog";
import { FIX_CLOCK, fixHttp } from "../../engine/game/fix";
import type { FixTest, MissionCorrection, MissionDefinition } from "../../engine/game/missionTypes";
import type { HttpResponse, World } from "../../engine/world/types";
import {
  activeAccounts,
  exposedPasswordAttack,
  homepageWorks,
  leakingPages,
  readAccounts,
  startingPages,
  strongPasswordsCheck,
} from "../shared/fixKit";
import {
  BACKUP_PATH,
  BACKUP_URL,
  BRIEFING,
  DEBRIEF,
  DEFAULT_PASSWORD,
  DEFAULT_USER,
  FIX_CATEGORIES,
  FIX_EXPLANATION,
  FIX_FILE_LABELS,
  FIX_TESTS,
  FLAG,
  GUIDES,
  HINTS,
  LOGIN_URL,
  OBJECTIVE_LABELS,
  OWNER_PASSWORD,
  OWNER_USER,
  PATH_CATEGORIES,
  PATH_LABELS,
  README_PATH,
  README_URL,
  ROBOTS_PATH,
  ROBOTS_TXT_FIXED,
  SITE_CONF_FIXED,
  SITE_CONF_PATH,
  SUMMARY,
  TARGET_IP,
  TITLE,
  USERS_CONF_FIXED,
  USERS_PATH,
} from "./content";
import { createBoulangerieWorld } from "./world";

// --- Chemins vers le flag ---

type PathKey = "defaut" | "sauvegarde";

/** Fichiers exposés : ce qu'ils révèlent (comptes dont ils donnent le mot de passe). */
const LEAKS: { key: PathKey; url: string; file: string; users: string[] }[] = [
  { key: "defaut", url: README_URL, file: README_PATH, users: [DEFAULT_USER] },
  { key: "sauvegarde", url: BACKUP_URL, file: BACKUP_PATH, users: [DEFAULT_USER, OWNER_USER] },
];

const normalize = (path: string) => "/" + path.split("/").filter((s) => s !== "" && s !== ".").join("/");

/** Fichier exposé lu par cet événement (page web obtenue, ou fichier lu sur la cible), sinon `null`. */
function leakRead(e: GameEvent): PathKey | null {
  if (e.type === "http_request" && e.host === TARGET_IP && e.status === 200 && e.method !== "HEAD") {
    return LEAKS.find((l) => l.url === normalize(e.path))?.key ?? null;
  }
  if (e.type === "file_read" && e.host === TARGET_IP) return LEAKS.find((l) => l.file === e.path)?.key ?? null;
  return null;
}

/**
 * Chemins des connexions réussies à l'espace de gestion. Chaque connexion est attribuée au dernier
 * fichier exposé lu avant elle qui donne le mot de passe de ce compte (les deux fichiers donnent celui
 * d'admin) ; sans lecture préalable, admin = identifiants par défaut devinés, sinon la sauvegarde.
 */
export function loginPaths(events: readonly GameEvent[]): Set<PathKey> {
  const found = new Set<PathKey>();
  const lastRead = new Map<PathKey, number>();
  events.forEach((e, i) => {
    const read = leakRead(e);
    if (read) lastRead.set(read, i);
    if (e.type !== "login_success" || e.host !== TARGET_IP || e.service !== "http") return;
    const candidates = LEAKS.filter((l) => l.users.includes(e.user) && lastRead.has(l.key));
    if (candidates.length > 0) {
      found.add(candidates.reduce((a, b) => (lastRead.get(b.key)! > lastRead.get(a.key)! ? b : a)).key);
    } else found.add(e.user === DEFAULT_USER ? "defaut" : "sauvegarde");
  });
  return found;
}

const isTargetPage = (e: GameEvent, paths: string[]) =>
  e.type === "http_request" && e.host === TARGET_IP && e.status === 200 && paths.includes(normalize(e.path));

// --- Correction ---

const LEAKED_PASSWORDS = [DEFAULT_PASSWORD, OWNER_PASSWORD];

/** Mots interdits dans un mot de passe robuste : la boulangerie, son patron, les noms des comptes et de l'espace. */
const FORBIDDEN_WORDS = ["martin", "boulangerie", "chouquette", "admin", "gestion"];

/** Comptes de users.conf (fichier corrigé compris), désactivés (mot de passe vide) compris. */
const accounts = (world: World) => readAccounts(world, TARGET_IP, USERS_PATH);

const get = (world: World, events: EventLog, path: string) =>
  fixHttp(world, events, TARGET_IP, { path, headers: { Host: TARGET_IP } });

function login(world: World, events: EventLog, user: string, pass: string) {
  return fixHttp(world, events, TARGET_IP, {
    method: "POST",
    path: LOGIN_URL,
    headers: { Host: TARGET_IP, "Content-Type": "application/x-www-form-urlencoded" },
    body: `identifiant=${encodeURIComponent(user)}&motdepasse=${encodeURIComponent(pass)}`,
  });
}

/** Pages du site d'origine : référence des mots de passe courts (voir `secretsIn`). */
const originalPage = startingPages(
  () => createBoulangerieWorld(FIX_CLOCK),
  (world, url) => get(world, new EventLog(), url),
);

/** Pages publiques qui laissent lire un mot de passe exposé ou celui d'un compte actif. */
const leakingPage = (world: World, events: EventLog, urls: string[]) =>
  leakingPages({
    urls,
    get: (url) => get(world, events, url),
    exposed: LEAKED_PASSWORDS,
    accounts: accounts(world),
    original: originalPage,
  });

/** Le mot de passe exposé essayé sur le compte d'origine et sur chaque compte existant. */
function exposedPasswordTest(id: string, label: string, category: string, user: string, pass: string): FixTest {
  return {
    id,
    label,
    category,
    check: (world, events) =>
      exposedPasswordAttack({
        users: [user, ...accounts(world).map((a) => a.user)],
        password: pass,
        login: (u, p) => login(world, events, u, p),
      }),
  };
}

/** Liens d'une page « Index of » vers des fichiers du même dossier. */
function listingLinks(base: string, res: HttpResponse | null): string[] {
  if (!res || res.status !== 200 || !res.body.includes("<title>Index of ")) return [];
  const links = [...res.body.matchAll(/<a href="([^"?/][^"]*)">/g)].map((m) => m[1]).filter((h) => !h.endsWith("/"));
  return links.map((h) => `${base}${decodeURIComponent(h)}`);
}

/** En-tête anti-clickjacking valable : X-Frame-Options DENY/SAMEORIGIN, ou frame-ancestors sans « * ». */
function frameProtected(res: HttpResponse): boolean {
  const h = (name: string) => Object.entries(res.headers).find(([k]) => k.toLowerCase() === name)?.[1];
  const xfo = h("x-frame-options")?.trim().toLowerCase();
  if (xfo === "deny" || xfo === "sameorigin") return true;
  const fa = /(?:^|;)\s*frame-ancestors\s+([^;]+)/i.exec(h("content-security-policy") ?? "")?.[1].trim().split(/\s+/);
  return fa !== undefined && fa.length > 0 && !fa.includes("*");
}

const correction: MissionCorrection = {
  files: [
    { host: TARGET_IP, path: USERS_PATH, label: FIX_FILE_LABELS.users, language: "text" },
    { host: TARGET_IP, path: README_PATH, label: FIX_FILE_LABELS.readme, language: "text" },
    { host: TARGET_IP, path: SITE_CONF_PATH, label: FIX_FILE_LABELS.site, language: "text" },
    { host: TARGET_IP, path: BACKUP_PATH, label: FIX_FILE_LABELS.backup, language: "ini" },
    { host: TARGET_IP, path: ROBOTS_PATH, label: FIX_FILE_LABELS.robots, language: "text" },
  ],
  attacks: [
    {
      // Fichiers publics hors des sauvegardes : les notes d'installation, et robots.txt (un mot de passe
      // déplacé d'un fichier exposé vers un autre reste exposé).
      id: "lisezmoi",
      label: FIX_TESTS.lisezmoi,
      category: PATH_CATEGORIES.defaut,
      check: (world, events) => leakingPage(world, events, [README_URL, "/robots.txt"]),
    },
    exposedPasswordTest("mot-de-passe-installation", FIX_TESTS.installation, PATH_CATEGORIES.defaut, DEFAULT_USER, DEFAULT_PASSWORD),
    {
      id: "liste-sauvegardes",
      label: FIX_TESTS.listeSauvegardes,
      category: PATH_CATEGORIES.sauvegarde,
      check: (world, events) => {
        const res = get(world, events, "/sauvegardes/");
        if (res?.status === 200 && res.body.includes("<title>Index of ")) {
          return {
            passed: false,
            detail:
              "Le serveur affiche encore la liste des fichiers de /sauvegardes/ (« Index of »). Sous Ubuntu, apache2.conf active « Options Indexes » pour tout /var/www/ : retirer une section ne suffit pas, il faut écrire « Options -Indexes ».",
          };
        }
        return { passed: true, detail: `/sauvegardes/ : HTTP ${res?.status ?? "sans réponse"}.` };
      },
    },
    {
      // La sauvegarde téléchargée directement (la liste désactivée ne la cache pas), et tout fichier que
      // la liste du dossier montrerait encore.
      id: "sauvegarde",
      label: FIX_TESTS.sauvegarde,
      category: PATH_CATEGORIES.sauvegarde,
      check: (world, events) => {
        const listed = listingLinks("/sauvegardes/", get(world, events, "/sauvegardes/"));
        return leakingPage(world, events, [...new Set([BACKUP_URL, ...listed])]);
      },
    },
    exposedPasswordTest("mot-de-passe-sauvegarde", FIX_TESTS.motDePasseSauvegarde, PATH_CATEGORIES.sauvegarde, OWNER_USER, OWNER_PASSWORD),
  ],
  functional: [
    {
      id: "accueil",
      label: FIX_TESTS.accueil,
      category: FIX_CATEGORIES.site,
      check: (world, events) => homepageWorks(get(world, events, "/"), "Boulangerie Martin", "la boulangerie"),
    },
    {
      id: "connexion-gestion",
      label: FIX_TESTS.gestion,
      category: FIX_CATEGORIES.gestion,
      check: (world, events) => {
        const page = get(world, events, "/gestion/");
        if (page?.status !== 200 || !page.body.includes('name="motdepasse"')) {
          return {
            passed: false,
            detail: `Le formulaire /gestion/ répond HTTP ${page?.status ?? "(aucune réponse)"} : M. Martin ne peut plus gérer ses commandes. Protège l'accès par un vrai mot de passe, pas en fermant l'espace.`,
          };
        }
        const ok = activeAccounts(accounts(world)).some((a) => login(world, events, a.user, a.pass)?.status === 200);
        return ok
          ? { passed: true }
          : { passed: false, detail: "Aucun compte de users.conf ne permet de se connecter (un mot de passe vide désactive le compte) : M. Martin ne peut plus gérer ses commandes." };
      },
    },
  ],
  hardening: [
    {
      id: "robots",
      label: FIX_TESTS.robots,
      category: FIX_CATEGORIES.discretion,
      check: (world, events) => {
        const res = get(world, events, "/robots.txt");
        return res?.status === 200 && /\/gestion/i.test(res.body)
          ? { passed: false, detail: "robots.txt nomme encore /gestion/ : tout visiteur peut le lire." }
          : { passed: true };
      },
    },
    {
      id: "anti-clickjacking",
      label: FIX_TESTS.clickjacking,
      category: FIX_CATEGORIES.entetes,
      check: (world, events) => {
        for (const url of ["/", "/gestion/"]) {
          const res = get(world, events, url);
          if (!res || !frameProtected(res)) {
            return { passed: false, detail: `${url} : ni X-Frame-Options (DENY ou SAMEORIGIN) ni Content-Security-Policy « frame-ancestors » dans la réponse.` };
          }
        }
        return { passed: true };
      },
    },
    {
      id: "mots-de-passe-robustes",
      label: FIX_TESTS.motsDePasse,
      category: FIX_CATEGORIES.motsDePasse,
      // Les comptes désactivés (mot de passe vide) ne permettent aucune connexion : ignorés.
      check: (world) => strongPasswordsCheck(accounts(world), FORBIDDEN_WORDS, "users.conf"),
    },
  ],
  explanation: FIX_EXPLANATION,
  reference: [
    { host: TARGET_IP, path: USERS_PATH, content: USERS_CONF_FIXED },
    { host: TARGET_IP, path: README_PATH, content: "" },
    { host: TARGET_IP, path: SITE_CONF_PATH, content: SITE_CONF_FIXED },
    { host: TARGET_IP, path: BACKUP_PATH, content: "" },
    { host: TARGET_IP, path: ROBOTS_PATH, content: ROBOTS_TXT_FIXED },
  ],
};

export const boulangerie: MissionDefinition = {
  id: "boulangerie",
  order: 1,
  title: TITLE,
  thematique: "web",
  niveau: 1,
  format: "scenario",
  etiquettes: ["reconnaissance", "http", "fichiers-exposes", "identifiants-faibles", "en-tetes-securite", "durcissement", "nmap", "curl"],
  xp: 150,
  summary: SUMMARY,
  briefing: BRIEFING,
  scope: [TARGET_IP],
  objectives: [
    {
      id: "scanner",
      label: OBJECTIVE_LABELS.scanner,
      guide: GUIDES.scanner,
      isDone: (ev) => ev.some((e) => e.type === "port_discovered" && e.host === TARGET_IP && e.port === 80),
      hints: HINTS.scanner,
    },
    {
      id: "visiter",
      label: OBJECTIVE_LABELS.visiter,
      guide: GUIDES.visiter,
      isDone: (ev) => ev.some((e) => isTargetPage(e, ["/", "/index.html"])),
      hints: HINTS.visiter,
    },
    {
      id: "gestion",
      label: OBJECTIVE_LABELS.gestion,
      guide: GUIDES.gestion,
      isDone: (ev) => ev.some((e) => isTargetPage(e, ["/gestion", "/gestion/index.html"])),
      hints: HINTS.gestion,
    },
    {
      id: "identifiants",
      label: OBJECTIVE_LABELS.identifiants,
      guide: GUIDES.identifiants,
      isDone: (ev) => ev.some((e) => leakRead(e) !== null),
      hints: HINTS.identifiants,
    },
    {
      id: "connexion",
      label: OBJECTIVE_LABELS.connexion,
      guide: GUIDES.connexion,
      isDone: (ev) => ev.some((e) => e.type === "login_success" && e.host === TARGET_IP),
      hints: HINTS.connexion,
    },
    {
      id: "flag",
      label: OBJECTIVE_LABELS.flag,
      guide: GUIDES.flag,
      isDone: (ev) => ev.some((e) => e.type === "flag_submitted" && e.correct),
      hints: HINTS.flag,
    },
  ],
  flag: FLAG,
  paths: [
    {
      id: "identifiants-par-defaut",
      label: PATH_LABELS.defaut,
      category: PATH_CATEGORIES.defaut,
      achieved: (ev) => loginPaths(ev).has("defaut"),
    },
    {
      id: "sauvegarde-exposee",
      label: PATH_LABELS.sauvegarde,
      category: PATH_CATEGORIES.sauvegarde,
      achieved: (ev) => loginPaths(ev).has("sauvegarde"),
    },
  ],
  debrief: DEBRIEF,
  createWorld: createBoulangerieWorld,
  correction,
};
