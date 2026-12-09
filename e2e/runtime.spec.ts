import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/** Premier chargement de Pyodide (≈ 14 Mo depuis le serveur de dev, contexte de navigateur neuf). */
const PYTHON_LOAD_TIMEOUT = 60_000;

async function runCode(page: Page, lang: "Python" | "JavaScript", code: string) {
  await page.getByLabel("Langage").selectOption({ label: lang });
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Exécuter" }).click();
}

/** Ouvre le banc d'essai et attend l'hydratation (sinon une saisie précoce peut être perdue). */
async function openHarness(page: Page) {
  await page.goto("/dev/runtime");
  await expect(page.getByTestId("isolation")).toHaveText("crossOriginIsolated : true");
}

const output = (page: Page) => page.getByTestId("output");
const status = (page: Page) => page.getByRole("status");

test.describe("exécuteur de code (/dev/runtime)", () => {
  test("Python : calcul, boucle infinie arrêtée, input() et arrêt pendant une saisie", async ({ page }) => {
    test.setTimeout(120_000);
    await openHarness(page);

    // Chargement à la demande, puis exécution.
    await runCode(page, "Python", "print(sum(range(10)))");
    await expect(status(page)).toContainText("Chargement de Python…");
    await expect(status(page)).toContainText("Code de sortie : 0", { timeout: PYTHON_LOAD_TIMEOUT });
    await expect(output(page)).toHaveText("45");

    // Boucle infinie : l'interface reste réactive, « Arrêter » rend la main en moins de 2 s.
    await runCode(page, "Python", "while True: pass");
    await expect(status(page)).toContainText("Exécution en cours…");
    await page.waitForTimeout(500);
    const start = Date.now();
    await page.getByLabel("Code").press("End"); // le thread principal répond
    expect(Date.now() - start).toBeLessThan(1_000);
    await page.getByRole("button", { name: "Arrêter" }).click();
    await expect(status(page)).toContainText("Code de sortie : 130", { timeout: 2_000 });
    await expect(output(page)).toContainText("KeyboardInterrupt");

    // L'exécution suivante fonctionne.
    await runCode(page, "Python", "print(1)");
    await expect(status(page)).toContainText("Code de sortie : 0");
    await expect(output(page)).toHaveText("1");

    // input() : demande bloquante, saisie reprise dans la sortie.
    await runCode(page, "Python", 'name = input("Nom ? ")\nprint("Salut", name)');
    const field = page.getByLabel("Saisie demandée : Nom ?");
    await field.fill("Kevin");
    await field.press("Enter");
    await expect(status(page)).toContainText("Code de sortie : 0");
    await expect(output(page)).toContainText("Nom ? Kevin");
    await expect(output(page)).toContainText("Salut Kevin");

    // « Arrêter » pendant l'attente d'une saisie.
    await runCode(page, "Python", 'input("Encore ? ")');
    await expect(page.getByLabel("Saisie demandée : Encore ?")).toBeVisible();
    await page.getByRole("button", { name: "Arrêter" }).click();
    await expect(status(page)).toContainText("Code de sortie : 130", { timeout: 2_000 });
    await expect(output(page)).toContainText("KeyboardInterrupt");
    await expect(page.getByLabel("Saisie demandée : Encore ?")).toHaveCount(0);
  });

  test("JavaScript : console.log, puis boucle infinie arrêtée", async ({ page }) => {
    await openHarness(page);
    await runCode(page, "JavaScript", "console.log(2+2)");
    await expect(status(page)).toContainText("Code de sortie : 0");
    await expect(output(page)).toHaveText("4");

    await runCode(page, "JavaScript", "while (true) {}");
    await expect(status(page)).toContainText("Exécution en cours…");
    await page.getByRole("button", { name: "Arrêter" }).click();
    await expect(status(page)).toContainText("Code de sortie : 130", { timeout: 2_000 });

    await runCode(page, "JavaScript", "console.log('encore')");
    await expect(output(page)).toHaveText("encore");
  });
});

test("crossOriginIsolated vaut true sur les pages de l'appli", async ({ page }) => {
  for (const path of ["/", "/missions/initiation", "/dev/runtime"]) {
    const res = await page.goto(path);
    expect(res?.headers()["cross-origin-opener-policy"]).toBe("same-origin");
    expect(res?.headers()["cross-origin-embedder-policy"]).toBe("require-corp");
    expect(await page.evaluate(() => crossOriginIsolated), path).toBe(true);
  }
  // Page publique (sans session).
  await page.context().clearCookies();
  await page.goto("/connexion");
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
});
