import { expect, type BrowserContext, type Page } from "@playwright/test";
import type { Player } from "./players.ts";

export const MISSION = "/missions/initiation";
const RUN_API = "**/api/missions/initiation/run";

/** Commandes qui réussissent « Premier contact ». Alice a déjà tapé les trois premières. */
export const SOLUTION = [
  "cat mission.txt",
  "nmap 10.10.0.10",
  "curl http://10.10.0.10/",
  'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
  "submit CYBERLAB{premier_contact_reussi}",
];
export const ALREADY_PLAYED = SOLUTION.slice(0, 3);

export const terminal = (page: Page) => page.getByRole("log");
export const doneObjectives = (page: Page) => page.locator('li[data-done="true"]');
export const saveStatus = (page: Page) => page.getByRole("banner").getByRole("status");

/** Remplit le formulaire de connexion affiché. */
export async function submitSignIn(page: Page, { email, password }: Player) {
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Mot de passe").fill(password);
  await page.getByRole("button", { name: "Se connecter" }).click();
}

/** Ouvre `path` sans session : connexion par le formulaire, puis retour à `path`. */
export async function signIn(page: Page, player: Player, path = MISSION) {
  await page.goto(`/connexion?retour=${encodeURIComponent(path)}`);
  await submitSignIn(page, player);
  await expect(page).toHaveURL(path);
}

export async function missionReady(page: Page) {
  await expect(page.locator("[data-hydrated]")).toBeVisible();
}

/** Sous 1024 px, une seule section est affichée à la fois. */
export async function goTab(page: Page, name: "Mission" | "Terminal" | "Objectifs") {
  const tab = page.getByRole("tab", { name });
  if (await tab.isVisible()) await tab.click();
}

/** Connexion, puis mission ouverte sur le terminal. */
export async function openMission(page: Page, player: Player) {
  await signIn(page, player);
  await missionReady(page);
  await goTab(page, "Terminal");
}

export async function type(page: Page, line: string) {
  const input = page.getByLabel("Commande", { exact: true });
  await input.fill(line);
  await input.press("Enter");
  // Le même champ, qui a un autre nom si la ligne demande un mot de passe.
  await expect(terminal(page).locator("..").locator("input")).toHaveValue("");
}

/** Confirme « Recommencer », sans attendre la suite. */
export async function askRestart(page: Page) {
  await page.getByRole("button", { name: "Recommencer" }).click();
  await page.getByRole("button", { name: "Oui, recommencer" }).click();
}

/** « Recommencer » a abouti, ou échoué : la confirmation a disparu. */
export async function restartOver(page: Page) {
  await expect(page.getByRole("button", { name: "Recommencer", exact: true })).toBeVisible();
}

/** Serveur lent : la prochaine sauvegarde n'arrive au serveur qu'à l'appel de la fonction renvoyée ; les autres passent. */
export async function holdNextSave(context: BrowserContext): Promise<() => void> {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  let isNext = true;
  await context.route(RUN_API, async (route) => {
    if (isNext && route.request().method() === "PUT") {
      isNext = false;
      await promise;
    }
    await route.continue();
  });
  return () => resolve(undefined);
}
