import { EventLog } from "../../engine/events/eventLog";
import { FIX_CLOCK, fixHttp } from "../../engine/game/fix";
import type { MissionCorrection, MissionDefinition } from "../../engine/game/missionTypes";
import type { World } from "../../engine/world/types";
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
  BRIEFING,
  DEBRIEF,
  FIX_CATEGORIES,
  FIX_EXPLANATION,
  FIX_FILE_LABELS,
  FIX_TESTS,
  FLAG,
  GUIDES,
  HINTS,
  INDEX_HTML_FIXED,
  INDEX_PATH,
  OBJECTIVE_LABELS,
  PATH_CATEGORY,
  PATH_LABEL,
  SUMMARY,
  TARGET_IP,
  TEST_PASSWORD,
  TEST_USER,
  TITLE,
  USERS_CONF_FIXED,
  USERS_PATH,
} from "./content";
import { createInitiationWorld } from "./world";

/** Mots interdits dans un mot de passe robuste : le nom de l'entreprise et celui du compte (règle P5-R13). */
const FORBIDDEN_WORDS = ["studio", "pixel", "webadmin", "admin"];

/** Comptes de users.conf (fichier corrigé compris), désactivés (mot de passe vide) compris. */
const accounts = (world: World) => readAccounts(world, TARGET_IP, USERS_PATH);

/** Connexion à l'espace d'administration, par le formulaire comme un visiteur (`curl -d`). */
function login(world: World, events: EventLog, user: string, pass: string) {
  return fixHttp(world, events, TARGET_IP, {
    method: "POST",
    path: "/login",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `user=${encodeURIComponent(user)}&pass=${encodeURIComponent(pass)}`,
  });
}

const home = (world: World, events: EventLog) => fixHttp(world, events, TARGET_IP, { path: "/" });

/** Pages du site d'origine : référence des mots de passe courts (voir `secretsIn`). */
const originalPage = startingPages(
  () => createInitiationWorld(FIX_CLOCK),
  (world, url) => fixHttp(world, new EventLog(), TARGET_IP, { path: url }),
);

const correction: MissionCorrection = {
  files: [
    { host: TARGET_IP, path: INDEX_PATH, label: FIX_FILE_LABELS.index, language: "html" },
    { host: TARGET_IP, path: USERS_PATH, label: FIX_FILE_LABELS.users, language: "text" },
  ],
  attacks: [
    {
      // Le chemin rejoué : lire le code de la page et y trouver un mot de passe (l'ancien, ou un nouveau
      // recopié n'importe où dans la page, commentaire ou texte masqué).
      id: "commentaire",
      label: FIX_TESTS.commentaire,
      category: PATH_CATEGORY,
      check: (world, events) =>
        leakingPages({
          urls: ["/"],
          get: () => home(world, events),
          exposed: [TEST_PASSWORD],
          accounts: accounts(world),
          original: originalPage,
        }),
    },
    {
      // Le mot de passe exposé est essayé sur le compte du commentaire et sur chaque compte existant
      // (un compte renommé qui le garde reste ouvert).
      id: "compte-expose",
      label: FIX_TESTS.compteExpose,
      category: PATH_CATEGORY,
      check: (world, events) =>
        exposedPasswordAttack({
          users: [TEST_USER, ...accounts(world).map((a) => a.user)],
          password: TEST_PASSWORD,
          login: (user, pass) => login(world, events, user, pass),
        }),
    },
  ],
  functional: [
    {
      id: "accueil",
      label: FIX_TESTS.accueil,
      category: FIX_CATEGORIES.site,
      check: (world, events) => homepageWorks(home(world, events), "Studio Pixel", "Studio Pixel"),
    },
    {
      id: "connexion-admin",
      label: FIX_TESTS.connexionAdmin,
      category: FIX_CATEGORIES.admin,
      check: (world, events) => {
        const ok = activeAccounts(accounts(world)).some((a) => login(world, events, a.user, a.pass)?.status === 200);
        return ok
          ? { passed: true }
          : { passed: false, detail: "Aucun compte de users.conf ne permet de se connecter (un mot de passe vide désactive le compte) : Studio Pixel ne peut plus administrer son site." };
      },
    },
  ],
  hardening: [
    {
      id: "mot-de-passe-robuste",
      label: FIX_TESTS.motDePasseRobuste,
      category: FIX_CATEGORIES.motsDePasse,
      // Les comptes désactivés (mot de passe vide) ne permettent aucune connexion : ignorés.
      check: (world) => strongPasswordsCheck(accounts(world), FORBIDDEN_WORDS, "users.conf"),
    },
  ],
  explanation: FIX_EXPLANATION,
  reference: [
    { host: TARGET_IP, path: INDEX_PATH, content: INDEX_HTML_FIXED },
    { host: TARGET_IP, path: USERS_PATH, content: USERS_CONF_FIXED },
  ],
};

export const initiation: MissionDefinition = {
  id: "initiation",
  order: 0,
  title: TITLE,
  thematique: "decouverte",
  niveau: 1,
  format: "scenario",
  etiquettes: ["reconnaissance", "http", "fuite-information", "identifiants-faibles", "durcissement", "nmap", "curl"],
  xp: 100,
  summary: SUMMARY,
  briefing: BRIEFING,
  scope: [TARGET_IP],
  objectives: [
    {
      id: "lire-ordre",
      label: OBJECTIVE_LABELS.lireOrdre,
      guide: GUIDES.lireOrdre,
      isDone: (ev) => ev.some((e) => e.type === "file_read" && e.host === "10.10.0.2" && e.path === "/home/recrue/mission.txt"),
      hints: HINTS.lireOrdre,
    },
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
      isDone: (ev) => ev.some((e) => e.type === "http_request" && e.host === TARGET_IP && (e.path === "/" || e.path === "/index.html") && e.status === 200),
      hints: HINTS.visiter,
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
      id: "commentaire-html",
      label: PATH_LABEL,
      category: PATH_CATEGORY,
      achieved: (ev) => ev.some((e) => e.type === "login_success" && e.user === "webadmin"),
    },
  ],
  debrief: DEBRIEF,
  createWorld: createInitiationWorld,
  correction,
};
