import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page, type Response } from "@playwright/test";
import type { Account } from "./fixtures";

export type Tab = "Mission" | "Terminal" | "Objectifs" | "Correction";

/** Commandes qui réussissent l'initiation (chemin du commentaire HTML). */
export const INITIATION_SOLUTION = [
  "cat mission.txt",
  "nmap 10.10.0.10",
  "curl http://10.10.0.10/",
  'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
  "submit CYBERLAB{premier_contact_reussi}",
];

/** Téléphone (sous 768 px, `md`) : pas de barre latérale, la navigation s'ouvre en tiroir (« Menu »). */
export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

/** Barre latérale (tablette, ordinateur) : navigation, nom du joueur, déconnexion. */
export const sidebar = (page: Page) => page.locator("#barre-laterale");

/**
 * Navigation principale affichée : la barre latérale, ou sur téléphone le tiroir ouvert par le bouton
 * « Menu » de la page visible (Next garde les pages précédentes, masquées, en cache).
 */
export async function openNavigation(page: Page): Promise<Locator> {
  if (!isPhone(page)) return sidebar(page);
  await page.getByRole("button", { name: "Menu" }).locator("visible=true").click();
  const drawer = page.getByRole("dialog", { name: "Menu" });
  await expect(drawer).toBeVisible();
  return drawer;
}

/** Va sur une page par la navigation principale (barre latérale ou tiroir). */
export async function navigate(page: Page, item: "Accueil" | "Missions" | "Atelier" | "Paramètres") {
  const nav = await openNavigation(page);
  await nav.getByRole("navigation", { name: "Navigation principale" }).getByRole("link", { name: item, exact: true }).click();
}

/** Retour à l'accueil depuis n'importe quelle page connectée. */
export async function goHome(page: Page) {
  await navigate(page, "Accueil");
  await expect(page).toHaveURL(/\/$/);
}

/** Page Missions affichée et hydratée (la recherche et les filtres répondent). */
export async function missionsReady(page: Page) {
  await expect(page.getByRole("heading", { level: 1, name: "Missions" })).toBeVisible();
  await expect(page.locator("[data-hydrated=true]:visible")).toHaveCount(1);
}

/** Page Missions par la navigation principale (barre latérale ou tiroir). */
export async function goMissions(page: Page) {
  await navigate(page, "Missions");
  await expect(page).toHaveURL(/\/missions$/);
  await missionsReady(page);
}

/** Page Missions ouverte par son adresse. */
export async function openMissions(page: Page) {
  await page.goto("/missions");
  await missionsReady(page);
}

/**
 * Carte d'une mission retrouvée par son titre : sur la page Missions, ou dans « Reprendre » sur l'accueil.
 * Next garde les pages quittées, masquées : `getByRole` ne voit que la page affichée.
 */
export const card = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: title, exact: true }) });

/** Accueil : un parcours (« Tes parcours »), retrouvé par son titre. */
export const parcoursCard = (page: Page, title: string) =>
  page.getByRole("region", { name: "Tes parcours" }).getByRole("group", { name: title, exact: true });

/** Sur la page Missions : toutes les missions sont ouvertes, chaque carte propose « Commencer », aucune « Réussis d'abord ». */
export async function expectAllOpen(page: Page, titles: readonly string[]) {
  for (const title of titles) await expect(card(page, title).getByRole("link", { name: "Commencer" })).toBeVisible();
  await expect(page.getByText(/Réussis d'abord/)).toHaveCount(0);
}

/**
 * Écran de mission affiché et hydraté (`slug` : adresse attendue). Next garde les pages précédentes,
 * masquées, en cache : seule la page visible compte.
 */
export async function missionReady(page: Page, slug?: string) {
  if (slug !== undefined) await expect(page).toHaveURL(new RegExp(`/missions/${slug}$`));
  await expect(page.locator("[data-hydrated=true]:visible")).toHaveCount(1);
}

/** Depuis la page Missions affichée : « Commencer » sur la carte de la mission, puis attente de l'écran. */
export async function startMission(page: Page, title: string, slug: string) {
  await card(page, title).getByRole("link", { name: "Commencer" }).click();
  await missionReady(page, slug);
}

/** Sur mobile (< 1024 px), un seul panneau est visible : on bascule d'onglet. */
export async function goTab(page: Page, name: Tab) {
  const tab = page.getByRole("tab", { name });
  if (await tab.isVisible()) await tab.click();
}

/**
 * Tape une ligne dans le terminal. Hors programme interactif, le champ s'appelle « Commande » ; pendant
 * ftp ou ssh, il porte la question posée (« Réponse demandée : … » ou « Mot de passe demandé : … »).
 */
export async function type(page: Page, label: string, line: string) {
  // Next garde les pages précédentes (masquées) en cache : on ne vise que le champ visible.
  const input = page.getByLabel(label, { exact: true }).locator("visible=true");
  await input.fill(line);
  await input.press("Enter");
  // Le champ change de nom quand la question change : on le retrouve par son rôle dans le terminal.
  await expect(page.getByLabel(/^(Commande$|Réponse demandée : |Mot de passe demandé : )/).locator("visible=true")).toHaveValue("");
}

export const run = (page: Page, command: string) => type(page, "Commande", command);

/**
 * Réponse réussie de la sauvegarde automatique de la mission `missionId` dont la dernière action est la
 * ligne `line` : à créer AVANT l'action qui la déclenche, puis à attendre (avant un rechargement…).
 */
export function runSaved(page: Page, missionId: string, line: string): Promise<Response> {
  return page.waitForResponse((r) => {
    const req = r.request();
    if (req.method() !== "PUT" || new URL(r.url()).pathname !== `/api/missions/${missionId}/run` || !r.ok()) return false;
    try {
      const actions = (JSON.parse(req.postData() ?? "") as { actions?: { line?: string }[] }).actions;
      return actions?.at(-1)?.line === line;
    } catch {
      return false;
    }
  });
}

/** Partie enregistrée par l'API de sauvegarde (le serveur rejoue les commandes). */
export async function saveRun(page: Page, missionId: string, lines: readonly string[]) {
  const res = await page.request.put(`/api/missions/${missionId}/run`, { data: { actions: lines.map((line) => ({ type: "cmd", line })) } });
  expect(res.ok(), `${missionId} : ${res.status()}`).toBe(true);
  return res;
}

/** Aucun défilement de la page elle-même (seuls les panneaux défilent). */
export async function expectNoPageScroll(page: Page, where = "") {
  const overflow = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth - window.innerWidth,
    y: document.documentElement.scrollHeight - window.innerHeight,
  }));
  expect(overflow.x, `défilement horizontal ${where}`.trim()).toBeLessThanOrEqual(0);
  expect(overflow.y, `défilement vertical ${where}`.trim()).toBeLessThanOrEqual(1);
}

/** Identifiants d'un compte neuf, unique. */
export const newAccount = (): Account => {
  const id = randomUUID().replaceAll("-", "").slice(0, 12);
  return { username: `e2e_${id}`, email: `e2e-${id}@example.test`, password: `mot-de-passe-${id}` };
};

/** Inscription par le formulaire ; arrivée sur l'accueil. */
export async function signUp(page: Page, a: Account) {
  await page.goto("/inscription");
  // Pendant la navigation, l'ancien formulaire peut coexister un instant : on cible celui de l'inscription.
  const form = page.locator("form").filter({ has: page.getByLabel("Pseudo") });
  await expect(form.getByRole("button", { name: "Créer mon compte" })).toBeEnabled();
  await form.getByLabel("Pseudo").fill(a.username);
  await form.getByLabel("E-mail").fill(a.email);
  await form.getByLabel("Mot de passe", { exact: true }).fill(a.password);
  await form.getByLabel("Confirmation du mot de passe").fill(a.password);
  await form.getByRole("button", { name: "Créer mon compte" }).click();
  await expect(page.getByRole("heading", { name: "CyberLab" })).toBeVisible();
}

/**
 * Clavier virtuel simulé : Playwright n'en affiche pas. `visualViewport` est remplacé avant le chargement
 * par un double qui suit le vrai, avec `keyboard(h)` pour réduire sa hauteur de `h` px (comme un clavier).
 */
export async function fakeKeyboard(page: Page) {
  await page.addInitScript(() => {
    const real = window.visualViewport;
    if (!real) return;
    const fake = new EventTarget();
    let keyboard = 0;
    for (const key of ["width", "offsetLeft", "offsetTop", "pageLeft", "pageTop", "scale"] as const) {
      Object.defineProperty(fake, key, { get: () => real[key] });
    }
    Object.defineProperty(fake, "height", { get: () => real.height - keyboard });
    for (const type of ["resize", "scroll"]) real.addEventListener(type, () => fake.dispatchEvent(new Event(type)));
    Object.defineProperty(window, "visualViewport", { get: () => fake, configurable: true });
    (window as unknown as { keyboard: (h: number) => void }).keyboard = (h) => {
      keyboard = h;
      fake.dispatchEvent(new Event("resize"));
    };
  });
}

/** Clavier simulé (`fakeKeyboard`) ouvert sur `height` px, ou refermé (0). */
export async function setKeyboard(page: Page, height: number) {
  await page.evaluate((h) => (window as unknown as { keyboard: (h: number) => void }).keyboard(h), height);
}
