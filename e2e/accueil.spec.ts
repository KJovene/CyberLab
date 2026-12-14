import Database from "better-sqlite3";
import type { Page, TestInfo } from "@playwright/test";
import { expect, test } from "./fixtures";
import { card, goHome, INITIATION_SOLUTION, missionReady, missionsReady, parcoursCard, saveRun } from "./helpers";

const E2E_DB = "./data/e2e.db";

/** Accueil chargé (partie dynamique comprise). */
async function openHome(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Tes parcours" })).toBeVisible();
}

const resume = (page: Page) => page.getByRole("region", { name: "Reprendre" });
const DONE = "Toutes les missions terminées. D'autres missions arriveront.";

/** Pas de défilement horizontal, puis capture de la page entière (`accueil-<état>-<projet>.png`). */
async function check(page: Page, info: TestInfo, state: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `défilement horizontal (${state})`).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `test-results/accueil-${state}-${info.project.name}.png`, fullPage: true, animations: "disabled" });
}

/** Marque terminées les missions données pour le compte (base du serveur de Playwright). */
function completeAll(email: string, missionIds: readonly string[]) {
  const db = new Database(E2E_DB);
  try {
    db.pragma("busy_timeout = 5000");
    const insert = db.prepare(
      "insert into mission_progress (user_id, mission_id, first_completed_at, best_base_xp) select id, ?, ?, 100 from user where email = ?",
    );
    for (const id of missionIds) expect(insert.run(id, Date.now(), email).changes).toBe(1);
  } finally {
    db.close();
  }
}

test("nouveau joueur : « Premiers pas » mis en avant, rien à reprendre, lien vers toutes les missions", async ({ page }, info) => {
  await openHome(page);
  await expect(resume(page)).toHaveCount(0);
  const premiers = parcoursCard(page, "Premiers pas");
  await expect(premiers.getByText("Commence ici")).toBeVisible();
  await expect(premiers).toContainText("0/3 terminées");
  await expect(parcoursCard(page, "Bases Linux")).toContainText("0/6 terminées");
  await expect(parcoursCard(page, "Bases Linux").getByText("Commence ici")).toHaveCount(0);
  // La grille des missions a quitté l'accueil : seuls les parcours y ont un titre de niveau 3.
  await expect(page.getByRole("main").getByRole("heading", { level: 3 })).toHaveText(["Premiers pas", "Bases Linux"]);
  await expect(page.getByText(DONE)).toHaveCount(0);
  await check(page, info, "nouveau");

  await page.getByRole("link", { name: "Toutes les missions" }).click();
  await expect(page).toHaveURL(/\/missions$/);
  await missionsReady(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await premiers.getByRole("link", { name: "Commencer : Premier contact" }).click();
  await missionReady(page, "initiation");
});

test("deux missions en cours : « Reprendre », la plus récemment jouée d'abord ; parcours à continuer", async ({ page }, info) => {
  await saveRun(page, "initiation", INITIATION_SOLUTION.slice(0, 2));
  await saveRun(page, "linux-journaux", ["cat ticket.txt"]);
  await openHome(page);
  await expect(resume(page).getByRole("heading", { level: 2 })).toHaveText("Reprendre");
  await expect(resume(page).getByRole("heading", { level: 3 })).toHaveText(["Les journaux du serveur", "Premier contact"]);
  await expect(card(page, "Premier contact").getByText("En cours · 2/5 objectifs")).toBeVisible();
  await expect(card(page, "Les journaux du serveur").getByText(/^En cours · \d+\/\d+ objectifs$/)).toBeVisible();
  // Plus un nouveau joueur : pas de mise en avant ; chaque parcours mène à sa mission en cours.
  await expect(page.getByText("Commence ici")).toHaveCount(0);
  await expect(parcoursCard(page, "Premiers pas").getByRole("link", { name: "Continuer : Premier contact" })).toBeVisible();
  // La mission en cours du parcours (P9-R9), pas la première non terminée.
  await expect(parcoursCard(page, "Bases Linux").getByRole("link", { name: "Continuer : Les journaux du serveur" })).toBeVisible();
  await check(page, info, "en-cours");

  await card(page, "Les journaux du serveur").getByRole("link", { name: "Reprendre" }).click();
  await missionReady(page, "linux-journaux");
});

test("tout terminé : message « tout terminé », chaque parcours marqué « Terminé », lien vers sa section", async ({ page, account, browserName }, info) => {
  // Les missions du catalogue, lues sur la page Missions (toutes à commencer pour ce compte neuf).
  await page.goto("/missions");
  await missionsReady(page);
  const ids = await page
    .getByRole("main")
    .getByRole("link", { name: "Commencer" })
    .evaluateAll((links) => links.map((a) => new URL((a as HTMLAnchorElement).href).pathname.split("/").at(-1)!));
  expect(ids.length).toBeGreaterThanOrEqual(9);
  completeAll(account.email, ids);

  await openHome(page);
  await expect(page.getByText(DONE).locator("visible=true")).toBeVisible();
  await expect(resume(page)).toHaveCount(0);
  for (const titre of ["Premiers pas", "Bases Linux"]) {
    const p = parcoursCard(page, titre);
    await expect(p.getByText("Terminé", { exact: true })).toBeVisible();
    await expect(p.getByRole("link", { name: /^(Continuer|Commencer) :/ })).toHaveCount(0);
  }
  await check(page, info, "termine");

  await parcoursCard(page, "Bases Linux").getByRole("link", { name: "Voir le parcours" }).click();
  await expect(page).toHaveURL(/\/missions#parcours-bases-linux$/);
  await missionsReady(page);
  const linux = page.getByRole("region", { name: "Bases Linux" });
  await expect(linux).toBeInViewport();

  // Remontée jusqu'à « Premier contact » (au-dessus de la section), mission ouverte, puis Retour : la position de
  // défilement est gardée, sans nouveau saut vers « Bases Linux ». WebKit seulement : sous Chromium, le routeur de
  // Next refait défiler vers l'ancre au Retour même sans l'effet du catalogue (vérifié en le désactivant).
  if (browserName === "webkit") {
    await card(page, "Premier contact").evaluate((el) => el.scrollIntoView({ block: "start" }));
    const before = await page.evaluate(() => window.scrollY);
    await card(page, "Premier contact").getByRole("link", { name: "Rejouer" }).click();
    await missionReady(page, "initiation");
    await page.goBack();
    await missionsReady(page);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 20);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThanOrEqual(20);
  }

  // Retour en haut, accueil, puis de nouveau « Voir le parcours » : la section revient à l'écran.
  await page.evaluate(() => window.scrollTo(0, 0));
  await goHome(page);
  await parcoursCard(page, "Bases Linux").getByRole("link", { name: "Voir le parcours" }).click();
  await expect(page).toHaveURL(/\/missions#parcours-bases-linux$/);
  await expect(linux).toBeInViewport();
});
