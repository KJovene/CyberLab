import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { card, expectNoPageScroll, goTab, INITIATION_SOLUTION as SOLUTION, missionReady, run, startMission } from "./helpers";

async function openMission(page: Page) {
  await page.goto("/");
  await startMission(page, "Premier contact", "initiation");
}

test("mission d'initiation de bout en bout", async ({ page }) => {
  await openMission(page);
  await goTab(page, "Terminal");

  for (const cmd of SOLUTION.slice(0, 3)) await run(page, cmd);
  await expect(page.getByRole("log")).toContainText("Pixel2024!");
  for (const cmd of SOLUTION.slice(3)) await run(page, cmd);

  await goTab(page, "Mission");
  await expect(page.getByRole("heading", { name: "Mission accomplie" })).toBeVisible();
  // Après la capture, l'onglet Objectifs devient Correction : les objectifs y sont rappelés.
  if (await page.getByRole("tab", { name: "Mission" }).isVisible()) {
    await expect(page.getByRole("tab", { name: "Objectifs" })).toHaveCount(0);
  }
  await goTab(page, "Correction");
  await expect(page.locator('li[data-done="true"]')).toHaveCount(5);

  // Régression : la page elle-même ne doit jamais défiler (seuls les panneaux défilent).
  for (const name of ["Mission", "Correction", "Terminal"] as const) {
    await goTab(page, name);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight,
    );
    expect(overflow, `défilement de page dans l'onglet ${name}`).toBeLessThanOrEqual(1);
  }

  await goTab(page, "Mission");
  await page.getByRole("button", { name: "Rejouer" }).click();
  // « Rejouer » efface d'abord la sauvegarde côté serveur : on attend la partie neuve.
  await expect(page.getByRole("heading", { name: "Mission accomplie" })).toBeHidden();
  await goTab(page, "Terminal");
  await expect(page.getByRole("log")).not.toContainText("Pixel2024!");
  await expect(page.getByRole("log").locator("div")).toHaveCount(0);
  await goTab(page, "Objectifs");
  await expect(page.locator('li[data-done="true"]')).toHaveCount(0);
});

test("indice et guide de l'objectif courant", async ({ page }, info) => {
  await openMission(page);
  if (info.project.name === "desktop") {
    // 1280×720 : le bouton d'indice reste visible sans défiler.
    await expect(page.getByRole("button", { name: "Demander un indice" })).toBeInViewport();
  }
  await expect(page.getByRole("region", { name: "Guide" })).toContainText("ordre de mission");
  await goTab(page, "Objectifs");
  await page.getByRole("button", { name: "Demander un indice" }).click();
  await expect(page.getByRole("status", { name: "Dernier indice" })).toContainText("fichier texte");
});

test("barre de touches mobile : flèche haut rappelle la commande", async ({ page, isMobile }) => {
  test.skip(!isMobile, "KeyBar visible uniquement sur mobile");
  await openMission(page);
  await goTab(page, "Terminal");
  await run(page, "cat mission.txt");
  await page.getByRole("button", { name: "Historique précédent" }).click();
  await expect(page.getByLabel("Commande", { exact: true }).locator("visible=true")).toHaveValue("cat mission.txt");
});

test("mobile : le journal reste collé en bas quand les suggestions apparaissent", async ({ page, isMobile }) => {
  test.skip(!isMobile, "scénario tactile");
  await openMission(page);
  await goTab(page, "Terminal");
  await run(page, "cat mission.txt");
  const input = page.getByLabel("Commande", { exact: true }).locator("visible=true");
  await input.fill("c");
  await input.press("Tab");
  await expect(page.getByRole("group", { name: "Suggestions" })).toBeVisible();
  await expect(page.getByRole("log").locator("div").last()).toBeInViewport();
});

test("mission inexistante : 404", async ({ page }) => {
  const res = await page.goto("/missions/inexistante");
  expect(res?.status()).toBe(404);
});

test("reprise après rechargement, puis Recommencer", async ({ page }) => {
  await openMission(page);
  await goTab(page, "Terminal");
  await run(page, "cat mission.txt");
  await run(page, "nmap 10.10.0.10");
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();

  await page.reload();
  await missionReady(page, "initiation");
  await goTab(page, "Terminal");
  await expect(page.getByRole("log")).toContainText("80/tcp");
  await goTab(page, "Objectifs");
  await expect(page.locator('li[data-done="true"]')).toHaveCount(2);

  // Confirmation en deux temps, sans défilement horizontal ni de la page.
  await page.getByRole("button", { name: "Recommencer" }).click();
  await expect(page.getByText("Tout effacer et recommencer ?")).toBeVisible();
  const overflow = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth - window.innerWidth,
    y: document.documentElement.scrollHeight - window.innerHeight,
  }));
  expect(overflow.x).toBeLessThanOrEqual(0);
  expect(overflow.y).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByRole("button", { name: "Recommencer" })).toBeVisible();

  await page.getByRole("button", { name: "Recommencer" }).click();
  await page.getByRole("button", { name: "Oui, recommencer" }).click();
  await expect(page.locator('li[data-done="true"]')).toHaveCount(0);

  await page.reload();
  await missionReady(page, "initiation");
  await goTab(page, "Terminal");
  await expect(page.getByRole("log").locator("div")).toHaveCount(0);
});

const INDEX = "/var/www/html/index.html";
const USERS = "/etc/webapp/users.conf";

test("phase de correction : rapport, correction validée, reprise et XP", async ({ page }, info) => {
  await openMission(page);
  await goTab(page, "Terminal");
  for (const cmd of SOLUTION) await run(page, cmd);

  // Le débrief mène au panneau de correction (onglet Correction sur mobile).
  await goTab(page, "Mission");
  const debrief = page.getByRole("region", { name: "Mission accomplie" });
  await expect(debrief).toContainText("Tu as trouvé tous les chemins vers le flag.");
  await debrief.getByRole("button", { name: "Corriger la faille" }).click();
  const panel = page.getByRole("region", { name: "Corriger la faille" });
  await expect(panel.getByRole("heading", { name: "Corriger la faille" })).toBeFocused();
  const editor = (path: string) => panel.getByRole("textbox", { name: `Fichier ${path}` });
  await expect(editor(INDEX)).toContainText("Pixel2024!");
  await editor(INDEX).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/visuel-correction-editeur-${info.project.name}.png`, animations: "disabled" });

  // Sans modification : refusée, l'attaque passe encore.
  await panel.getByRole("button", { name: "Vérifier ma correction" }).click();
  await expect(panel.getByRole("alert")).toContainText("Correction refusée");
  await expect(panel.locator('li[data-passed="false"]').first()).toContainText("l'attaque passe encore (Fuite d'information)");
  await expectNoPageScroll(page);
  await page.screenshot({ path: `test-results/visuel-correction-refusee-${info.project.name}.png`, animations: "disabled" });

  // Commentaire retiré, mot de passe changé.
  await editor(INDEX).fill("<!DOCTYPE html>\n<h1>Studio Pixel</h1>\n");
  await panel.getByRole("button", { name: /users\.conf/ }).click();
  await expect(editor(USERS)).toContainText("webadmin:Pixel2024!");
  await editor(USERS).fill("webadmin:Lanterne-Corail-58!\n");
  await panel.getByRole("button", { name: "Vérifier ma correction" }).click();
  await expect(panel.getByRole("status")).toContainText("Correction validée");
  await expect(panel.getByText("Faille corrigée", { exact: true })).toBeVisible();
  await expect(panel.getByText(/\+60 XP/)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();
  await expectNoPageScroll(page);
  await page.screenshot({ path: `test-results/visuel-correction-validee-${info.project.name}.png`, animations: "disabled" });

  // Reprise : la correction et le dernier rapport sont restaurés.
  await page.reload();
  await missionReady(page, "initiation");
  await goTab(page, "Correction");
  await expect(panel.getByText("Faille corrigée", { exact: true })).toBeVisible();
  await expect(editor(INDEX)).not.toContainText("Pixel2024!");
  await goTab(page, "Mission");
  // Correctif de référence affiché une seule fois : dans le débrief sur mobile et tablette, dans le panneau
  // de correction (affiché à côté du débrief) sur grand écran.
  const reference = page.getByRole("heading", { name: "Correctif de référence" });
  await expect((info.project.name === "desktop" ? panel : debrief).getByRole("heading", { name: "Correctif de référence" })).toBeVisible();
  await expect(reference.locator("visible=true")).toHaveCount(1);

  // Accueil : 100 XP de base + 50 de correction + 10 de renforcement.
  await page.getByRole("link", { name: "← Missions" }).click();
  await expect(card(page, "Premier contact").getByText("160 XP", { exact: true })).toBeVisible();
});
