import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { fakeKeyboard, isPhone, navigate, setKeyboard } from "./helpers";

/** Catalogue affiché et hydraté (React a pris la main : la saisie et les filtres répondent). */
async function catalogueReady(page: Page) {
  await expect(page.getByRole("heading", { level: 1, name: "Missions" })).toBeVisible();
  await expect(page.locator("[data-hydrated=true]:visible")).toHaveCount(1);
}

const searchBox = (page: Page) => page.getByRole("searchbox", { name: "Rechercher une mission" });
const cardTitles = (page: Page) => page.getByRole("main").getByRole("heading", { level: 3 });
const status = (page: Page) => page.getByRole("main").getByRole("status");

/**
 * Coche (ou décoche) une valeur d'un critère : liste déroulante sur tablette et ordinateur, panneau
 * « Filtres » sur téléphone (refermé ensuite par « Voir N missions »).
 */
async function toggleFilter(page: Page, criterion: string, value: RegExp) {
  if (isPhone(page)) {
    await page.getByRole("button", { name: /^Filtres/ }).click();
    const sheet = page.getByRole("dialog", { name: "Filtres" });
    await sheet.getByRole("group", { name: criterion }).getByRole("checkbox", { name: value }).click();
    await sheet.getByRole("button", { name: /^Voir \d+ missions?$/ }).click();
    await expect(sheet).toBeHidden();
    return;
  }
  await page.getByRole("button", { name: new RegExp(`^${criterion}`) }).click();
  const menu = page.getByRole("group", { name: criterion });
  const box = menu.getByRole("checkbox", { name: value });
  const wasChecked = await box.isChecked();
  await box.click();
  // La page n'est pas remontée : la liste reste ouverte, la case change, et (Chromium) garde le focus —
  // WebKit ne donne pas le focus à une case cliquée.
  await expect(box).toBeChecked({ checked: !wasChecked });
  await expect(menu).toBeVisible();
  if (page.context().browser()?.browserType().name() === "chromium") await expect(box).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
}

test("recherche « nmap » : résultats pendant la frappe, adresse mise à jour", async ({ page }) => {
  await page.goto("/");
  await navigate(page, "Missions");
  await expect(page).toHaveURL(/\/missions$/);
  await catalogueReady(page);
  // Sans recherche : les parcours.
  await expect(page.getByRole("heading", { level: 2, name: "Premiers pas" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Bases Linux" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Bases Linux" })).toContainText("0/6 terminées");

  await searchBox(page).pressSequentially("nmap");
  await expect(cardTitles(page)).toHaveText(["Premier contact", "La boulangerie en ligne", "Le serveur oublié"]);
  await expect(status(page)).toHaveText("3 missions");
  await expect(page).toHaveURL(/\/missions\?q=nmap$/);
  await expect(page.getByRole("heading", { level: 2, name: "Premiers pas" })).toBeHidden();

  // Préfixe et accents : « réseau » ≡ « reseau » ≡ « RÉS ».
  await searchBox(page).fill("RÉS");
  await expect(cardTitles(page)).toContainText(["Le serveur oublié"]);
});

test("filtres Linux + Débutant, aucun résultat puis Retour du navigateur", async ({ page }) => {
  await page.goto("/missions");
  await catalogueReady(page);
  await toggleFilter(page, "Thématique", /Linux et système/);
  await expect(page).toHaveURL(/\/missions\?thematique=linux$/);
  await expect(cardTitles(page)).toHaveCount(6);

  await toggleFilter(page, "Niveau", /Débutant/);
  await expect(page).toHaveURL(/\/missions\?thematique=linux&niveau=1$/);
  await expect(cardTitles(page)).toHaveText(["Premiers pas sur le poste"]);
  await expect(status(page)).toHaveText("1 mission");

  // Découverte au lieu de Linux, puis une recherche qui ne laisse rien.
  await toggleFilter(page, "Thématique", /Découverte/);
  await toggleFilter(page, "Thématique", /Linux et système/);
  await expect(page).toHaveURL(/\/missions\?thematique=decouverte&niveau=1$/);
  await searchBox(page).fill("journaux");
  await expect(page.getByText(/Aucune mission ne correspond/)).toBeVisible();
  await expect(page).toHaveURL(/q=journaux/);

  // Retour : l'état précédent revient, résultats et champ compris (la recherche tapée remplaçait l'entrée).
  await page.goBack();
  await expect(page).toHaveURL(/\/missions\?thematique=decouverte,linux&niveau=1$/);
  await expect(searchBox(page)).toHaveValue("");
  await expect(cardTitles(page)).toHaveText(["Premier contact", "Premiers pas sur le poste"]);
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/\/missions\?thematique=linux$/);
  await expect(cardTitles(page)).toHaveCount(6);
  await page.goBack();
  await expect(page).toHaveURL(/\/missions$/);
  await expect(page.getByRole("heading", { level: 2, name: "Bases Linux" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Effacer les filtres" })).toBeHidden();
});

test("recherche pas encore écrite et réseau lent : la navigation lancée aussitôt n'est pas annulée", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "latence réseau émulée par CDP (Chromium)");
  await page.goto("/missions");
  await catalogueReady(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: -1, uploadThroughput: -1 });

  // Clic sur « Commencer » moins de 200 ms après la frappe (écriture différée de la recherche pas encore faite).
  await searchBox(page).fill("journaux");
  const card = page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Les journaux du serveur" }) });
  await card.getByRole("link", { name: "Commencer" }).click();
  await expect(page).toHaveURL(/\/missions\/linux-journaux$/, { timeout: 15_000 });
  // La recherche a bien été gardée dans l'entrée quittée.
  await page.goBack();
  await expect(page).toHaveURL(/\/missions\?q=journaux$/, { timeout: 15_000 });
  await expect(searchBox(page)).toHaveValue("journaux");

  // Même chose avec un lien de la barre latérale.
  await searchBox(page).fill("web");
  await navigate(page, "Atelier");
  await expect(page).toHaveURL(/\/atelier$/, { timeout: 15_000 });
});

test("lien partagé rechargé : recherche et filtres conservés, adresse fabriquée sans erreur", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`/missions?q=journaux&thematique=xx,linux&niveau=9`);
  await catalogueReady(page);
  await expect(searchBox(page)).toHaveValue("journaux");
  await expect(cardTitles(page)).toHaveText(["Les journaux du serveur"]);
  await page.reload();
  await catalogueReady(page);
  await expect(searchBox(page)).toHaveValue("journaux");
  await expect(cardTitles(page)).toHaveText(["Les journaux du serveur"]);

  // Recherche démesurée : tronquée à 100 caractères, jamais d'erreur.
  await page.goto(`/missions?q=${"a".repeat(5000)}&statut=terminee`);
  await catalogueReady(page);
  await expect(searchBox(page)).toHaveValue("a".repeat(100));
  await expect(page.getByText(/Aucune mission ne correspond/)).toBeVisible();
  const clear = page.getByRole("button", { name: "Effacer les filtres" });
  await clear.first().click();
  await expect(page).toHaveURL(/\/missions$/);
  await expect(searchBox(page)).toHaveValue("");
  await expect(status(page)).toHaveText("9 missions");
  expect(errors).toEqual([]);
});

test("téléphone : panneau de filtres atteignable clavier ouvert, focus rendu au bouton", async ({ page }) => {
  test.skip(!isPhone(page), "téléphone seulement");
  await fakeKeyboard(page);
  await page.goto("/missions");
  await catalogueReady(page);
  await searchBox(page).click();
  await searchBox(page).pressSequentially("linux");
  await setKeyboard(page, 300);
  const opener = page.getByRole("button", { name: /^Filtres/ });
  await opener.click();
  const sheet = page.getByRole("dialog", { name: "Filtres" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Fermer les filtres" })).toBeFocused();

  // Clavier toujours ouvert (300 px) : « Voir N missions » reste au-dessus (une fois le panneau monté).
  const voir = sheet.getByRole("button", { name: "Voir 6 missions" });
  const visibleHeight = await page.evaluate(() => window.visualViewport!.height);
  await expect
    .poll(async () => {
      const box = await voir.boundingBox();
      return box ? box.y + box.height : Infinity;
    }, { message: "au-dessus du clavier" })
    .toBeLessThanOrEqual(visibleHeight + 1);
  expect((await voir.boundingBox())!.y, "dans l'écran").toBeGreaterThanOrEqual(0);
  await voir.click({ trial: true });

  await setKeyboard(page, 0);
  await sheet.getByRole("group", { name: "Niveau" }).getByRole("checkbox", { name: /Débutant/ }).click();
  await expect(page).toHaveURL(/\/missions\?q=linux&niveau=1$/);
  await sheet.getByRole("button", { name: "Voir 1 mission" }).click();
  await expect(sheet).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(opener).toHaveText("Filtres · 1");
  await expect(cardTitles(page)).toHaveText(["Premiers pas sur le poste"]);

  // Échap et le fond referment aussi, focus rendu.
  await opener.click();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(opener).toBeFocused();
  await opener.click();
  await page.getByTestId("fond-des-filtres").click({ position: { x: 20, y: 20 } });
  await expect(sheet).toBeHidden();
  await expect(opener).toBeFocused();
});

test("pas de défilement horizontal, capture", async ({ page }, info) => {
  await page.goto("/missions?thematique=linux");
  await catalogueReady(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // Densité : trois colonnes à 1280 px barre latérale dépliée, une seule sur téléphone.
  const lefts = new Set(
    await page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3 }) })
      .evaluateAll((items) => items.map((li) => Math.round(li.getBoundingClientRect().left))),
  );
  if (info.project.name === "desktop") expect(lefts.size, "colonnes à 1280 px").toBeGreaterThanOrEqual(3);
  if (isPhone(page)) expect(lefts.size, "colonnes sur téléphone").toBe(1);
  await page.screenshot({ path: `test-results/visuel-catalogue-${info.project.name}.png`, fullPage: true, animations: "disabled" });
  await page.goto("/missions");
  await catalogueReady(page);
  await page.screenshot({ path: `test-results/visuel-catalogue-sections-${info.project.name}.png`, fullPage: true, animations: "disabled" });
});
