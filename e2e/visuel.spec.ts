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
