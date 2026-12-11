import { expect, hideNextDevOverlay, test } from "./fixtures";

/** Luminance relative approximative d'une couleur CSS `rgb(r, g, b)` (0 noir, 1 blanc). */
const lightness = (rgb: string) => {
  const [r, g, b] = rgb.match(/\d+/g)!.map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
};

test("Paramètres : choisir « Clair » l'applique, le garde au rechargement et l'enregistre sur le compte", async ({
  page,
}) => {
  await page.goto("/parametres");
  await expect(page.getByRole("heading", { name: "Paramètres", level: 1 })).toBeVisible();
  const group = page.getByRole("radiogroup", { name: "Thème" });
  await expect(group.getByRole("radio", { name: "CyberLab" })).toBeChecked();

  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/settings" && r.request().method() === "PUT");
  await group.getByText("Clair", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "clair");
  expect((await saved).ok()).toBe(true);
  await expect(page.getByText("Thème enregistré sur ton compte.")).toBeVisible();
  await expect(group.getByRole("radio", { name: "Clair", exact: true })).toBeChecked();

  // Pas de flash : le thème est déjà posé quand l'analyse du HTML atteint <body> (avant tout script de React).
  await page.addInitScript(() => {
    const w = window as unknown as { themeAtBody?: string | null };
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      w.themeAtBody = document.documentElement.getAttribute("data-theme");
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  expect(await page.evaluate(() => (window as unknown as { themeAtBody?: string }).themeAtBody)).toBe("clair");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "clair");
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(lightness(background), `fond ${background}`).toBeGreaterThan(0.9);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("light");
  // Next peut rendre la balise plus d'une fois (en-tête et métadonnées en flux) : toutes suivent le thème.
  const metas = await page.locator('meta[name="theme-color"]').evaluateAll((els) => els.map((e) => e.getAttribute("content")));
  expect(metas.length).toBeGreaterThan(0);
  expect(new Set(metas)).toEqual(new Set(["#F2F4F7"]));
  await expect(page.getByRole("radio", { name: "Clair", exact: true })).toBeChecked();
});

test("le thème suit le compte : connexion depuis un autre navigateur", async ({ page, account, browser, baseURL }) => {
  const r = await page.request.put("/api/settings", { data: { theme: "clair-contraste" } });
  expect(r.ok()).toBe(true);

  const other = await browser.newContext({ baseURL });
  try {
    const fresh = await other.newPage();
    await hideNextDevOverlay(fresh);
    await fresh.goto("/connexion");
    // Rien en cache sur ce navigateur : thème par défaut avant la connexion.
    await expect(fresh.locator("html")).toHaveAttribute("data-theme", "cyberlab");
    await expect(fresh.getByRole("button", { name: "Se connecter" })).toBeEnabled();
    await fresh.getByLabel("E-mail").fill(account.email);
    await fresh.getByLabel("Mot de passe").fill(account.password);
    await fresh.getByRole("button", { name: "Se connecter" }).click();
    await expect(fresh).toHaveURL(/\/$/);
    await expect(fresh.locator("html")).toHaveAttribute("data-theme", "clair-contraste");
    expect(await fresh.evaluate(() => localStorage.getItem("cyberlab-theme"))).toBe("clair-contraste");
    const background = await fresh.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(background).toBe("rgb(255, 255, 255)");
  } finally {
    await other.close();
  }
});

test("le thème du compte l'emporte sur le cache au chargement", async ({ page }) => {
  await page.goto("/parametres");
  await page.evaluate(() => localStorage.setItem("cyberlab-theme", "noir"));
  const r = await page.request.put("/api/settings", { data: { theme: "minuit" } });
  expect(r.ok()).toBe(true);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "minuit");
  expect(await page.evaluate(() => localStorage.getItem("cyberlab-theme"))).toBe("minuit");
});
