import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function expectNoHorizontalScroll(page: Page, where: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `défilement horizontal sur ${where}`).toBeLessThanOrEqual(0);
}

test("accueil : pas de défilement horizontal", async ({ page }, info) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "CyberLab" })).toBeVisible();
  await expectNoHorizontalScroll(page, "l'accueil");
  await page.screenshot({ path: `test-results/visuel-accueil-${info.project.name}.png`, fullPage: true, animations: "disabled" });
});

test("mission : pas de défilement de page, capture", async ({ page }, info) => {
  await page.goto("/missions/initiation");
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();
  const tab = page.getByRole("tab", { name: "Terminal" });
  if (await tab.isVisible()) await tab.click();

  const input = page.getByLabel("Commande");
  await input.fill("nmap 10.10.0.10");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(page.getByRole("log")).toContainText("open");

  await expectNoHorizontalScroll(page, "la mission");
  const vertical = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(vertical, "défilement vertical de la page de mission").toBeLessThanOrEqual(1);

  if (info.project.name === "tablet") {
    await expect(page.getByRole("button", { name: "Historique précédent" })).toBeVisible();
  }
  if (info.project.name === "desktop") {
    await expect(page.getByRole("button", { name: "Historique précédent" })).toBeHidden();
  }
  await page.screenshot({ path: `test-results/visuel-mission-${info.project.name}.png`, animations: "disabled" });
});

test("atelier : pas de défilement de page, éditeur en 16 px, captures", async ({ page }, info) => {
  await page.goto("/atelier");
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();
  const editor = page.getByRole("textbox", { name: "Code de exemples/bonjour.py" });
  await expect(editor).toContainText("Bonjour depuis CyberLab");
  // Zone éditable en 16 px au moins : pas de zoom iOS au focus.
  const fontSize = await editor.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize).toBeGreaterThanOrEqual(16);
  await editor.click({ position: { x: 40, y: 20 } });

  await expectNoHorizontalScroll(page, "l'Atelier");
  const vertical = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(vertical, "défilement vertical de l'Atelier").toBeLessThanOrEqual(1);
  const symbols = page.getByRole("toolbar", { name: "Symboles de code" });
  if (info.project.name === "desktop") await expect(symbols).toBeHidden();
  else await expect(symbols).toBeVisible();
  await page.screenshot({ path: `test-results/visuel-atelier-code-${info.project.name}.png`, animations: "disabled" });

  // Une exécution JavaScript (sans chargement de Python) pour voir la sortie.
  const tab = page.getByRole("tab", { name: "Fichiers" });
  if (await tab.isVisible()) await tab.click();
  await page.getByRole("button", { name: "exemples/requete_http.js", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Code de exemples/requete_http.js" })).toBeVisible();
  await page.getByRole("button", { name: "Exécuter" }).click();
  await expect(page.getByRole("log", { name: "Sortie" })).toContainText("réseau simulé");
  await expectNoHorizontalScroll(page, "la sortie de l'Atelier");
  await page.screenshot({ path: `test-results/visuel-atelier-sortie-${info.project.name}.png`, animations: "disabled" });
});

test("mission : onglet Code, pas de défilement de page, onglets tactiles, capture", async ({ page }, info) => {
  // Téléphone : la plus petite largeur visée (375 px).
  if (info.project.name === "mobile") await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/missions/initiation");
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();
  const tab = page.getByRole("tab", { name: "Code" });
  if (await tab.isVisible()) await tab.click();
  else await page.getByRole("button", { name: "Code", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Code de exemples/bonjour.py" })).toContainText("Bonjour depuis CyberLab");

  await expectNoHorizontalScroll(page, "l'onglet Code de la mission");
  const vertical = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(vertical, "défilement vertical de l'onglet Code").toBeLessThanOrEqual(1);
  if (info.project.name !== "desktop") {
    // Quatre onglets sur la largeur d'un téléphone : chacun reste une cible d'au moins 44 px.
    for (const name of ["Mission", "Terminal", "Code", "Objectifs"]) {
      const box = await page.getByRole("tab", { name }).boundingBox();
      expect(box?.width, `largeur de l'onglet ${name}`).toBeGreaterThanOrEqual(44);
      expect(box?.height, `hauteur de l'onglet ${name}`).toBeGreaterThanOrEqual(44);
    }
  }
  await page.screenshot({ path: `test-results/visuel-mission-code-${info.project.name}.png`, animations: "disabled" });
});
