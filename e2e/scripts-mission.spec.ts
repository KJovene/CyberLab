import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/** Premier chargement de Pyodide (≈ 14 Mo depuis le serveur de dev, contexte de navigateur neuf). */
const PYTHON_LOAD_TIMEOUT = 60_000;
const VISITER = "Afficher la page d'accueil du site";

async function openMission(page: Page) {
  await page.goto("/");
  await page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Premier contact" }) }).getByRole("link", { name: "Commencer" }).click();
  await expect(page).toHaveURL(/\/missions\/initiation$/);
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();
}

/** Mobile : onglet ; ordinateur : bascule Terminal/Code (ou rien pour Mission/Objectifs, toujours visibles). */
async function go(page: Page, name: "Mission" | "Terminal" | "Code" | "Objectifs") {
  const tab = page.getByRole("tab", { name });
  if (await tab.isVisible()) {
    await tab.click();
    return;
  }
  if (name === "Terminal" || name === "Code") await page.getByRole("button", { name, exact: true }).click();
}

/** Ouvre un fichier de la bibliothèque (mobile : la liste s'affiche d'abord avec « Fichiers »). */
async function openFile(page: Page, path: string) {
  const fileButton = page.getByRole("button", { name: path, exact: true });
  const toggle = page.getByRole("button", { name: "Fichiers", exact: true });
  if ((await toggle.isVisible()) && !(await fileButton.isVisible())) await toggle.click();
  await fileButton.click();
  await expect(page.getByRole("textbox", { name: `Code de ${path}` })).toBeVisible();
}

const log = (page: Page) => page.getByRole("log");
const command = (page: Page) => page.getByLabel("Commande");

async function type(page: Page, line: string) {
  await command(page).fill(line);
  await command(page).press("Enter");
}

async function expectNoPageScroll(page: Page, where: string) {
  const overflow = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth - window.innerWidth,
    y: document.documentElement.scrollHeight - window.innerHeight,
  }));
  expect(overflow.x, `défilement horizontal : ${where}`).toBeLessThanOrEqual(0);
  expect(overflow.y, `défilement vertical : ${where}`).toBeLessThanOrEqual(1);
}

test("scripts dans la mission : onglet Code, terminal, reprise, erreurs, Ctrl+C", async ({ page }, info) => {
  test.setTimeout(180_000);
  await openMission(page);

  // Onglet Code : l'exemple JavaScript, exécuté contre le réseau simulé de la mission.
  await go(page, "Code");
  await openFile(page, "exemples/requete_http.js");
  const editor = page.getByRole("textbox", { name: "Code de exemples/requete_http.js" });
  await expect(editor).toContainText("fetch(");
  // Sous lg, les longues lignes sont renvoyées à la ligne (pas de défilement horizontal du code).
  if (info.project.name === "desktop") await expect(editor).not.toHaveClass(/cm-lineWrapping/);
  else await expect(editor).toHaveClass(/cm-lineWrapping/);
  await expectNoPageScroll(page, "onglet Code");
  await page.screenshot({ path: `test-results/scripts-mission-code-${info.project.name}.png`, animations: "disabled" });

  await page.getByRole("button", { name: "Exécuter" }).click();
  // Bascule sur le terminal : invite + commande, puis la sortie du script.
  await expect(log(page)).toBeVisible();
  await expect(log(page)).toContainText("node exemples/requete_http.js");
  // Ordinateur : le champ du terminal a le focus (Ctrl+C utilisable aussitôt).
  if (info.project.name === "desktop") await expect(command(page)).toBeFocused();
  await expect(log(page)).toContainText("Statut : 200");
  await expect(log(page)).toContainText("<!DOCTYPE html>");
  await expect(command(page)).not.toHaveAttribute("readonly");
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();
  await expectNoPageScroll(page, "terminal après un script");
  await page.screenshot({ path: `test-results/scripts-mission-terminal-${info.project.name}.png`, animations: "disabled" });
  await go(page, "Objectifs");
  await expect(page.locator('li[data-done="true"]').filter({ hasText: VISITER })).toHaveCount(1);

  // Depuis le terminal aussi ; « ls ~/scripts » montre la bibliothèque.
  await go(page, "Terminal");
  await type(page, "ls ~/scripts/exemples");
  await expect(log(page)).toContainText("requete_http.js");
  await type(page, "node exemples/requete_http.js");
  await expect(log(page).getByText("Statut : 200")).toHaveCount(2);
  await expect(command(page)).not.toHaveAttribute("readonly");
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();

  // Reprise : la sortie des scripts (rejouée depuis l'action, sans exécuter de code) et l'objectif.
  await page.reload();
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();
  await go(page, "Terminal");
  await expect(log(page)).toContainText("node exemples/requete_http.js");
  await expect(log(page).getByText("Statut : 200")).toHaveCount(2);
  await go(page, "Objectifs");
  await expect(page.locator('li[data-done="true"]').filter({ hasText: VISITER })).toHaveCount(1);

  // Fichier introuvable : message réaliste.
  await go(page, "Terminal");
  await type(page, "python inexistant.py");
  await expect(log(page)).toContainText(
    "python: can't open file '/home/recrue/scripts/inexistant.py': [Errno 2] No such file or directory",
  );

  // Boucle infinie Python : Ctrl+C rend la main au terminal.
  await go(page, "Code");
  const files = page.getByRole("button", { name: "Fichiers", exact: true });
  if (await files.isVisible()) await files.click();
  await page.getByRole("button", { name: "Nouveau fichier" }).click();
  const name = page.getByLabel("Nom du nouveau fichier");
  await name.fill("boucle.py");
  await name.press("Enter");
  await page.getByRole("textbox", { name: "Code de boucle.py" }).fill("while True:\n    pass\n");
  await go(page, "Terminal");
  await type(page, "python boucle.py");
  await expect(command(page)).toHaveAttribute("readonly");
  await expect(command(page)).toHaveAttribute("placeholder", "Script en cours — Ctrl+C pour l'arrêter", {
    timeout: PYTHON_LOAD_TIMEOUT,
  });
  await page.waitForTimeout(300);
  if (info.project.name === "desktop") await command(page).press("Control+c");
  else await page.getByRole("button", { name: "Interrompre (Ctrl+C)" }).click();
  await expect(log(page)).toContainText("KeyboardInterrupt", { timeout: 5_000 });
  await expect(command(page)).not.toHaveAttribute("readonly");
  await type(page, "whoami");
  await expect(log(page).locator("div").last()).toHaveText("recrue");
});
