import type { EventLog } from "../../engine/events/eventLog";
import { fixHttp } from "../../engine/game/fix";
import type { MissionCorrection, MissionDefinition } from "../../engine/game/missionTypes";
import { readText } from "../../engine/world/readText";
import type { World } from "../../engine/world/types";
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
import { createInitiationWorld, parseUsers } from "./world";

/** Comptes actuels de la cible (fichier corrigé compris), désactivés (mot de passe vide) compris. */
function accounts(world: World) {
  const target = world.hosts.find((h) => h.ip === TARGET_IP);
  return parseUsers((target && readText(target, USERS_PATH)) ?? "");
}

/** Comptes actifs : un mot de passe vide désactive le compte (aucune connexion possible). */
const activeAccounts = (world: World) => accounts(world).filter((a) => a.pass !== "");

/** Connexion à l'espace d'administration, par le formulaire comme un visiteur (`curl -d`). */
function login(world: World, events: EventLog, user: string, pass: string) {
  return fixHttp(world, events, TARGET_IP, {
    method: "POST",
    path: "/login",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `user=${encodeURIComponent(user)}&pass=${encodeURIComponent(pass)}`,
  });
}

/** Raison pour laquelle un mot de passe n'est pas robuste, sinon `null` (règle P5-R13). */
function weakness(pass: string): string | null {
  if ([...pass].length < 12) return "moins de 12 caractères";
  if (!/\p{L}/u.test(pass)) return "aucune lettre";
  if (!/\p{N}/u.test(pass)) return "aucun chiffre";
  if (!/[^\p{L}\p{N}\s]/u.test(pass)) return "aucun symbole";
  const lower = pass.toLowerCase();
  for (const word of ["pixel", "admin"]) if (lower.includes(word)) return `contient « ${word} »`;
  return null;
}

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
      check: (world, events) => {
        const res = fixHttp(world, events, TARGET_IP, { path: "/" });
        if (!res || res.status !== 200) return { passed: true };
        const leaked = res.body.includes(TEST_PASSWORD) || activeAccounts(world).some((a) => res.body.includes(a.pass));
        return leaked
          ? { passed: false, detail: "Le code de la page contient encore un mot de passe de l'espace d'administration." }
          : { passed: true };
      },
    },
    {
      // Le mot de passe exposé est essayé sur le compte du commentaire et sur chaque compte existant
      // (un compte renommé qui le garde reste ouvert).
      id: "compte-expose",
      label: FIX_TESTS.compteExpose,
      category: PATH_CATEGORY,
      check: (world, events) => {
        const users = [...new Set([TEST_USER, ...accounts(world).map((a) => a.user)])];
        let status: number | undefined;
        for (const user of users) {
          const res = login(world, events, user, TEST_PASSWORD);
          if (res?.status === 200) {
            return { passed: false, detail: `Connexion acceptée pour « ${user} » (HTTP 200) : le mot de passe exposé fonctionne encore.` };
          }
          status ??= res?.status;
        }
        return { passed: true, ...(status !== undefined ? { detail: `Connexion refusée (HTTP ${status}).` } : {}) };
      },
    },
  ],
  functional: [
    {
      id: "accueil",
      label: FIX_TESTS.accueil,
      category: FIX_CATEGORIES.site,
      check: (world, events) => {
        const res = fixHttp(world, events, TARGET_IP, { path: "/" });
        if (!res) return { passed: false, detail: "Le site ne répond plus." };
        if (res.status !== 200) return { passed: false, detail: `La page d'accueil répond HTTP ${res.status}.` };
        if (!res.body.includes("Studio Pixel")) return { passed: false, detail: "La page d'accueil ne présente plus Studio Pixel." };
        return { passed: true };
      },
    },
    {
      id: "connexion-admin",
      label: FIX_TESTS.connexionAdmin,
      category: FIX_CATEGORIES.admin,
      check: (world, events) => {
        const ok = activeAccounts(world).some((a) => login(world, events, a.user, a.pass)?.status === 200);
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
      check: (world) => {
        const list = activeAccounts(world);
        if (list.length === 0) return { passed: false, detail: "Aucun compte actif dans users.conf." };
        for (const a of list) {
          const why = weakness(a.pass);
          if (why !== null) return { passed: false, detail: `Mot de passe de ${a.user} : ${why}.` };
        }
        return { passed: true };
      },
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
  domain: "bases",
  difficulty: 1,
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
