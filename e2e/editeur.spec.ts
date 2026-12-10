import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/** Captures relues à la main (barre au-dessus du clavier, liste d'autocomplétion). */
const SHOTS = process.env.E2E_SHOTS_DIR ?? "test-results";

const editor = (page: Page) => page.getByRole("textbox", { name: "Code de exemples/bonjour.py" });
const symbols = (page: Page) => page.getByRole("toolbar", { name: "Symboles de code" });

/** Atelier ouvert sur l'exemple Python, éditeur vidé et focalisé ; compte les pertes de focus. */
async function emptyEditor(page: Page) {
  await page.goto("/atelier");
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();
  const code = editor(page);
  await expect(code).toContainText("Bonjour depuis CyberLab");
  await code.fill("");
  await code.click();
  await code.evaluate((el) => {
    (window as unknown as { blurs: number }).blurs = 0;
    el.addEventListener("blur", () => (window as unknown as { blurs: number }).blurs++);
  });
  return code;
}

/**
 * CodeMirror ignore Entrée et Tab dans les 75 ms qui suivent une mise à jour de la liste (une frappe
 * rapide suivie d'Entrée donne un retour à la ligne) : un humain ne valide pas aussi vite.
 */
const settled = (page: Page) => page.waitForTimeout(200);

const blurs = (page: Page) => page.evaluate(() => (window as unknown as { blurs: number }).blurs);

/**
 * Clavier virtuel simulé : Playwright n'en affiche pas. `visualViewport` est remplacé avant le chargement
 * par un double qui suit le vrai, avec `keyboard(h)` pour réduire sa hauteur de `h` px (comme un clavier).
 */
async function fakeKeyboard(page: Page) {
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

test.describe("Éditeur sur écran tactile", () => {
  test.skip(({ isMobile }) => !isMobile, "barre de symboles : écran tactile seulement");

  test("toucher un symbole l'insère et laisse le focus (et le clavier) dans l'éditeur", async ({ page }) => {
    const code = await emptyEditor(page);
    await page.getByRole("button", { name: "Parenthèse ouvrante" }).tap();
    await page.getByRole("button", { name: "Guillemet" }).tap();
    await page.getByRole("button", { name: "Indenter (4 espaces)" }).tap();
    await expect.poll(() => code.evaluate((el) => el.textContent)).toBe('("    ');
    await expect(code).toBeFocused();
    expect(await blurs(page)).toBe(0);
    // Les touches ne prennent jamais le focus au doigt.
    await expect(page.getByRole("button", { name: "Guillemet" })).not.toBeFocused();
  });

  test("clavier ouvert : la barre se pose juste au-dessus, sans cacher la ligne du curseur ; refermé : à sa place", async ({
    page,
  }, info) => {
    await fakeKeyboard(page);
    const code = await emptyEditor(page);
    // Assez de lignes pour remplir l'éditeur : le curseur est sur la dernière, tout en bas.
    await code.fill(Array.from({ length: 40 }, (_, i) => `print(${i})`).join("\n"));
    await code.click();
    await page.keyboard.press("Meta+ArrowDown");
    const atRest = await symbols(page).boundingBox();

    const keyboardHeight = 320;
    await page.evaluate((h) => (window as unknown as { keyboard: (h: number) => void }).keyboard(h), keyboardHeight);
    const visibleBottom = await page.evaluate(() => window.visualViewport!.height);
    await expect.poll(async () => (await symbols(page).boundingBox())?.y).toBeLessThan(atRest!.y);
    const floating = (await symbols(page).boundingBox())!;
    expect(Math.abs(floating.y + floating.height - visibleBottom)).toBeLessThanOrEqual(1);

    // La ligne du curseur reste visible au-dessus de la barre.
    const cursor = page.locator(".cm-cursor-primary").locator("visible=true");
    await expect.poll(async () => {
      const box = await cursor.boundingBox();
      return box ? box.y + box.height : Infinity;
    }).toBeLessThanOrEqual(floating.y);

    // Toucher un symbole dans cette position : inséré, focus gardé.
    await page.getByRole("button", { name: "Deux-points" }).tap();
    await expect(code).toContainText("print(39):");
    await expect(code).toBeFocused();
    expect(await blurs(page)).toBe(0);
    await page.screenshot({ path: `${SHOTS}/editeur-clavier-${info.project.name}.png`, animations: "disabled" });

    await page.evaluate(() => (window as unknown as { keyboard: (h: number) => void }).keyboard(0));
    await expect.poll(async () => (await symbols(page).boundingBox())?.y).toBe(atRest!.y);
  });

  test("autocomplétion au doigt : options de 44 px, toucher une option l'insère sans perdre le focus", async ({ page }, info) => {
    const code = await emptyEditor(page);
    await page.keyboard.type("pri");
    const option = page.getByRole("option").filter({ hasText: /^print/ });
    await expect(option).toBeVisible();
    expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await settled(page);
    await page.screenshot({ path: `${SHOTS}/editeur-autocompletion-${info.project.name}.png`, animations: "disabled" });
    await option.tap();
    await expect.poll(() => code.evaluate((el) => el.textContent)).toBe("print");
    await expect(code).toBeFocused();
    expect(await blurs(page)).toBe(0);
  });
});

test.describe("Autocomplétion au clavier", () => {
  test.skip(({ isMobile }) => isMobile, "ordinateur");

  test("« pri » propose print, Entrée l'insère ; Échap ferme ; Tab indente sans liste", async ({ page }, info) => {
    const code = await emptyEditor(page);
    await page.keyboard.type("pri");
    const list = page.getByRole("listbox");
    await expect(list.getByRole("option").filter({ hasText: /^print/ })).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/editeur-autocompletion-${info.project.name}.png`, animations: "disabled" });
    await settled(page);
    await page.keyboard.press("Enter");
    await expect.poll(() => code.evaluate((el) => el.textContent)).toBe("print");
    await expect(list).toBeHidden();

    await page.keyboard.type("(le");
    await expect(list.getByRole("option").filter({ hasText: /^len/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    await expect.poll(() => code.evaluate((el) => el.textContent)).toBe("print(le");

    await page.keyboard.press("Home");
    await page.keyboard.press("Tab");
    await expect.poll(() => code.evaluate((el) => el.textContent)).toBe("    print(le");
    await expect(code).toBeFocused();
  });

  test("JavaScript : « console.lo » propose log, Tab l'accepte", async ({ page }) => {
    await page.goto("/atelier");
    await expect(page.locator("[data-hydrated=true]")).toBeVisible();
    await page.getByRole("button", { name: "exemples/requete_http.js", exact: true }).click();
    const code = page.getByRole("textbox", { name: "Code de exemples/requete_http.js" });
    await expect(code).toBeVisible();
    await code.fill("");
    await code.click();
    await page.keyboard.type("console.lo");
    await expect(page.getByRole("option").filter({ hasText: /^log/ })).toBeVisible();
    await settled(page);
    await page.keyboard.press("Tab");
    await expect.poll(() => code.evaluate((el) => el.textContent)).toBe("console.log");
  });
});
