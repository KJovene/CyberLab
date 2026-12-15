import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { expectNoPageScroll, isPhone, missionReady, navigate, sidebar } from "./helpers";

const width = async (page: Page) => (await sidebar(page).boundingBox())?.width ?? 0;

/** Avertissements et erreurs de la console (hydratation comprise). */
function consoleProblems(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  return problems;
}

test.describe("barre latérale (tablette, ordinateur)", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 1280) < 768, "téléphone : navigation en tiroir");

  test("visible, élément actif, réductible ; l'état survit au rechargement, sans attendre React", async ({ page }) => {
    const problems = consoleProblems(page);
    await page.goto("/");
    const bar = sidebar(page);
    await expect(bar).toBeVisible();
    const nav = bar.getByRole("navigation", { name: "Navigation principale" });
    await expect(nav.getByRole("link", { name: "Accueil", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Missions" })).toHaveAttribute("href", "/missions");
    await expect(nav.getByRole("link", { name: "Missions" })).not.toHaveAttribute("aria-current");
    await expect(nav.getByRole("link", { name: "Atelier" })).not.toHaveAttribute("aria-current");
    await expect(nav.getByRole("link", { name: "Paramètres" })).toHaveAttribute("href", "/parametres");
    await expect(bar.getByRole("button", { name: "Se déconnecter" })).toBeEnabled();
    expect(await width(page)).toBeGreaterThan(200);

    // Survol : fond visible sur un élément de la navigation (distinct du focus, qui est un contour).
    // Écran tactile (tablette) : pas de survol (`@media (hover: hover)`).
    if (!(await page.evaluate(() => matchMedia("(hover: none)").matches))) {
      const atelier = nav.getByRole("link", { name: "Atelier" });
      const before = await atelier.evaluate((el) => getComputedStyle(el).backgroundColor);
      await atelier.hover();
      await expect.poll(() => atelier.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(before);
    }

    await navigate(page, "Atelier");
    await expect(page).toHaveURL(/\/atelier$/);
    await expect(nav.getByRole("link", { name: "Atelier" })).toHaveAttribute("aria-current", "page");
    await expect(page.locator("[data-hydrated=true]:visible")).toHaveCount(1);

    await bar.getByRole("button", { name: "Réduire la barre latérale" }).click();
    await expect(bar).toHaveAttribute("data-reduite", "");
    await expect.poll(() => width(page)).toBeLessThanOrEqual(64);
    // Réduite : libellés en infobulle et noms accessibles inchangés.
    await expect(nav.getByRole("link", { name: "Missions" })).toBeVisible();
    await expectNoPageScroll(page, "Atelier, barre réduite");

    // Rechargement : réduite, sans saut (et sans avertissement d'hydratation).
    await page.reload();
    await expect(page.locator("[data-hydrated=true]:visible")).toHaveCount(1);
    await expect(bar).toHaveAttribute("data-reduite", "");
    expect(await width(page)).toBeLessThanOrEqual(64);
    await expect(bar.getByRole("button", { name: "Déplier la barre latérale" })).toHaveAttribute("aria-expanded", "false");
    expect(problems).toEqual([]);

    // Sans JavaScript de l'application (React jamais chargé) : le script d'avant affichage suffit.
    await page.route(/\/_next\/static\/.*\.js/, (route) => route.abort());
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(bar).toHaveAttribute("data-reduite", "");
    expect(await width(page)).toBeLessThanOrEqual(64);
    await page.unroute(/\/_next\/static\/.*\.js/);

    await page.reload();
    await bar.getByRole("button", { name: "Déplier la barre latérale" }).click();
    await expect(bar).not.toHaveAttribute("data-reduite");
    await expect.poll(() => width(page)).toBeGreaterThan(200);
    await page.reload();
    await expect(bar.getByRole("button", { name: "Réduire la barre latérale" })).toBeVisible();
    expect(await width(page)).toBeGreaterThan(200);
  });

  test("Missions mène au catalogue et reste actif sur une mission ; Accueil ramène à l'accueil", async ({ page }) => {
    await page.goto("/");
    const nav = sidebar(page).getByRole("navigation", { name: "Navigation principale" });
    await navigate(page, "Missions");
    await expect(page).toHaveURL(/\/missions$/);
    await expect(page.getByRole("heading", { level: 1, name: "Missions" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Missions" })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Accueil", exact: true })).not.toHaveAttribute("aria-current");

    await page.goto("/missions/initiation");
    await missionReady(page, "initiation");
    await expect(nav.getByRole("link", { name: "Missions" })).toHaveAttribute("aria-current", "page");

    await navigate(page, "Accueil");
    await expect(page).toHaveURL(/\/$/);
    await expect(nav.getByRole("link", { name: "Accueil", exact: true })).toHaveAttribute("aria-current", "page");
  });

  test("le logo CyberLab ramène à l'accueil : depuis le catalogue, depuis une mission, barre réduite", async ({ page }) => {
    const logo = sidebar(page).getByRole("link", { name: "CyberLab — accueil" });
    await page.goto("/missions");
    await expect(logo).toHaveAttribute("href", "/");
    await logo.click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1, name: "CyberLab" })).toBeVisible();

    await page.goto("/missions/initiation");
    await missionReady(page, "initiation");
    await sidebar(page).getByRole("button", { name: "Réduire la barre latérale" }).click();
    await expect(sidebar(page)).toHaveAttribute("data-reduite", "");
    // Réduite : le symbole seul, toujours un lien vers l'accueil.
    await expect(logo.getByTestId("logo-mark").locator("visible=true")).toHaveCount(1);
    await logo.click();
    await expect(page).toHaveURL(/\/$/);
    await sidebar(page).getByRole("button", { name: "Déplier la barre latérale" }).click();
  });

  test("mission : pleine largeur à droite de la barre, sans défilement de page (dépliée et réduite)", async ({ page }) => {
    await page.goto("/missions/initiation");
    await missionReady(page, "initiation");
    await expect(page.getByRole("button", { name: "Menu" })).toBeHidden();
    await expectNoPageScroll(page, "mission, barre dépliée");
    await sidebar(page).getByRole("button", { name: "Réduire la barre latérale" }).click();
    await expect.poll(() => width(page)).toBeLessThanOrEqual(64);
    await expectNoPageScroll(page, "mission, barre réduite");
    const header = await page.getByRole("heading", { level: 1, name: "Premier contact" }).boundingBox();
    expect(header?.x ?? 0, "le titre suit la barre réduite").toBeLessThan(120);
  });
});

test.describe("tiroir de navigation (téléphone)", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 1280) >= 768, "tablette et ordinateur : barre latérale");

  test("pas de barre permanente ; Menu ouvre le tiroir, Échap et le fond le ferment, il mène à l'Atelier", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "CyberLab" })).toBeVisible();
    await expect(sidebar(page)).toBeHidden();
    const menu = page.getByRole("button", { name: "Menu" });
    await menu.click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("link", { name: "Accueil", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(drawer.getByRole("link", { name: "Missions" })).toHaveAttribute("href", "/missions");
    await expect(drawer.getByRole("button", { name: "Se déconnecter" })).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Fermer le menu" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menu).toBeFocused();

    await menu.click();
    await page.getByTestId("fond-du-tiroir").click({ position: { x: 360, y: 400 } });
    await expect(drawer).toBeHidden();

    await navigate(page, "Atelier");
    await expect(page).toHaveURL(/\/atelier$/);
    await expect(drawer).toBeHidden();
    await expect(page.locator("[data-hydrated=true]:visible")).toHaveCount(1);
    await expectNoPageScroll(page, "Atelier");

    // Le catalogue, depuis le tiroir ; « Missions » actif.
    await navigate(page, "Missions");
    await expect(page).toHaveURL(/\/missions$/);
    await expect(page.getByRole("heading", { level: 1, name: "Missions" })).toBeVisible();
    await page.getByRole("button", { name: "Menu" }).locator("visible=true").click();
    await expect(drawer.getByRole("link", { name: "Missions" })).toHaveAttribute("aria-current", "page");
  });

  test("le logo du tiroir ramène à l'accueil depuis une mission et referme le tiroir", async ({ page }) => {
    await page.goto("/missions/initiation");
    await missionReady(page, "initiation");
    await page.getByRole("button", { name: "Menu" }).locator("visible=true").click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await drawer.getByRole("link", { name: "CyberLab — accueil" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: "CyberLab" })).toBeVisible();
  });

  test("mission : le bouton menu est dans la barre du haut, les onglets du bas restent", async ({ page }) => {
    await page.goto("/missions/initiation");
    await missionReady(page, "initiation");
    const menu = page.getByRole("button", { name: "Menu" }).locator("visible=true");
    const header = await page.getByRole("banner").locator("visible=true").boundingBox();
    const menuBox = await menu.boundingBox();
    expect(menuBox && header && menuBox.y < header.y + header.height).toBe(true);
    await expect(page.getByRole("tab", { name: "Terminal" })).toBeVisible();
    await menu.click();
    await expect(page.getByRole("dialog", { name: "Menu" })).toBeVisible();
    await expectNoPageScroll(page, "tiroir ouvert sur la mission");
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "Terminal" }).click();
    await expect(page.getByLabel("Commande", { exact: true })).toBeVisible();
    await expectNoPageScroll(page, "mission");
  });
});

test("accueil sur grand écran : pleine largeur, parcours en grille", async ({ page }) => {
  test.skip(isPhone(page), "grand écran seulement");
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  const list = page.getByRole("region", { name: "Tes parcours" }).getByRole("list");
  await expect(list).toBeVisible();
  const main = await page.getByRole("main").boundingBox();
  const bar = await sidebar(page).boundingBox();
  expect((main?.width ?? 0) + (bar?.width ?? 0), "la page occupe toute la largeur à droite de la barre").toBeGreaterThan(1590);
  const lefts = new Set(await list.getByRole("listitem").evaluateAll((items) => items.map((li) => Math.round(li.getBoundingClientRect().left))));
  expect(lefts.size, "au moins deux colonnes de parcours").toBeGreaterThanOrEqual(2);
  // Texte courant : lignes lisibles (≤ 80 caractères, environ 80ch).
  // Accroche : missions d'attaque et missions Linux (administration).
  const intro = page.getByText("Entraîne-toi sur des systèmes simulés : tests d'intrusion, avec l'autorisation de leurs propriétaires fictifs, et administration Linux au terminal.");
  const ratio = await intro.evaluate((el) => {
    const probe = document.createElement("span");
    probe.textContent = "0".repeat(80);
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap";
    el.appendChild(probe);
    const w = probe.getBoundingClientRect().width;
    probe.remove();
    return el.getBoundingClientRect().width / w;
  });
  expect(ratio).toBeLessThanOrEqual(1.01);
});
