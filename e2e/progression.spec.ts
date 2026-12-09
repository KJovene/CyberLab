import type { Page } from "@playwright/test";
import { anonymousTest as test, expect } from "./fixtures";
import { card as missionCard, goTab, INITIATION_SOLUTION as SOLUTION, missionReady, newAccount, run, signUp } from "./helpers";

/** Le bouton est désactivé tant que la page n'est pas hydratée. */
async function signOut(page: Page) {
  const button = page.getByRole("button", { name: "Se déconnecter" });
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page).toHaveURL(/\/connexion/);
}

const card = (page: Page) => missionCard(page, "Premier contact");

async function waitForMission(page: Page) {
  await missionReady(page, "initiation");
}

test("parcours complet : inscription, reprise, déconnexion, réussite, revoir, rejouer", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));

  const account = newAccount();

  // Sans session : redirection vers la connexion.
  await page.goto("/");
  await expect(page).toHaveURL(/\/connexion/);

  // Inscription : l'accueil montre une Recrue à 0 XP et l'initiation à commencer.
  await page.getByRole("link", { name: "Crée un compte" }).click();
  await expect(page).toHaveURL(/\/inscription/);
  // Pendant la navigation, l'ancien formulaire peut coexister un instant : on cible celui de l'inscription.
  const form = page.locator("form").filter({ has: page.getByLabel("Pseudo") });
  await form.getByLabel("Pseudo").fill(account.username);
  await form.getByLabel("E-mail").fill(account.email);
  await form.getByLabel("Mot de passe", { exact: true }).fill(account.password);
  await form.getByLabel("Confirmation du mot de passe").fill(account.password);
  await form.getByRole("button", { name: "Créer mon compte" }).click();
  await expect(page.getByRole("heading", { name: "CyberLab" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(account.username).locator("visible=true")).toBeVisible();
  await expect(page.getByText("Recrue", { exact: true }).locator("visible=true")).toBeVisible();
  await expect(page.getByText("0 XP", { exact: true }).locator("visible=true")).toBeVisible();
  await expect(card(page).getByRole("link", { name: "Commencer" })).toBeVisible();

  // Deux commandes, retour aux missions : la carte indique la progression.
  await card(page).getByRole("link", { name: "Commencer" }).click();
  await waitForMission(page);
  await goTab(page, "Terminal");
  await run(page, SOLUTION[0]);
  await run(page, SOLUTION[1]);
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();
  await page.getByRole("link", { name: "← Missions" }).click();
  await expect(card(page).getByText("En cours · 2/5 objectifs")).toBeVisible();

  // Reprendre : l'état est restauré, y compris après rechargement.
  await card(page).getByRole("link", { name: "Reprendre" }).click();
  await waitForMission(page);
  for (let i = 0; i < 2; i++) {
    await goTab(page, "Terminal");
    await expect(page.getByRole("log")).toContainText("80/tcp");
    await goTab(page, "Objectifs");
    await expect(page.locator('li[data-done="true"]')).toHaveCount(2);
    if (i === 0) {
      await page.reload();
      await waitForMission(page);
    }
  }

  // Déconnexion puis reconnexion : la partie est toujours là.
  await page.goto("/");
  await signOut(page);
  await page.getByRole("button", { name: "Se connecter" }).waitFor();
  await expect(page.getByRole("button", { name: "Se connecter" })).toBeEnabled();
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Mot de passe").fill(account.password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(card(page).getByText("En cours · 2/5 objectifs")).toBeVisible();

  // Finir la mission puis revenir au tableau de bord.
  await card(page).getByRole("link", { name: "Reprendre" }).click();
  await waitForMission(page);
  await goTab(page, "Terminal");
  for (const cmd of SOLUTION.slice(2)) await run(page, cmd);
  await goTab(page, "Mission");
  await expect(page.getByRole("heading", { name: "Mission accomplie" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();
  await page.getByRole("link", { name: "← Missions" }).click();
  await expect(card(page).getByText(/✓ Terminée le \d{2}\/\d{2}\/\d{4}/)).toBeVisible();
  await expect(card(page).getByText("100 XP", { exact: true })).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "67");
  await expect(page.getByText("Encore 50 XP pour devenir Apprenti").locator("visible=true")).toBeVisible();

  // Revoir : la partie capturée avec son bandeau.
  await card(page).getByRole("link", { name: "Revoir" }).click();
  await waitForMission(page);
  await goTab(page, "Mission");
  await expect(page.getByRole("heading", { name: "Mission accomplie" })).toBeVisible();
  await page.getByRole("link", { name: "← Missions" }).click();

  // Rejouer (confirmation en deux temps) : terminal vide ; l'accueil garde le badge et l'XP.
  await card(page).getByRole("button", { name: "Rejouer" }).click();
  await expect(card(page).getByText("Effacer ta partie terminée et rejouer ?")).toBeVisible();
  await card(page).getByRole("button", { name: "Oui, rejouer" }).click();
  await waitForMission(page);
  await goTab(page, "Terminal");
  await expect(page.getByRole("log").locator("div")).toHaveCount(0);
  await page.getByRole("link", { name: "← Missions" }).click();
  await expect(card(page).getByText(/✓ Terminée le/)).toBeVisible();
  await expect(card(page).getByText("100 XP", { exact: true })).toBeVisible();

  expect(errors.filter((e) => /hydrat/i.test(e)), "erreurs d'hydratation").toEqual([]);
});

test("changement de compte dans le même onglet : aucune partie d'un autre compte", async ({ page }) => {
  const a = newAccount();
  const b = newAccount();
  await signUp(page, a);
  await card(page).getByRole("link", { name: "Commencer" }).click();
  await waitForMission(page);
  await goTab(page, "Terminal");
  await run(page, SOLUTION[0]);
  await run(page, SOLUTION[1]);
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();
  await page.getByRole("link", { name: "← Missions" }).click();
  await expect(card(page).getByText("En cours · 2/5 objectifs")).toBeVisible();
  await signOut(page);

  await signUp(page, b);
  await expect(card(page).getByRole("link", { name: "Commencer" })).toBeVisible();
  await card(page).getByRole("link", { name: "Commencer" }).click();
  await waitForMission(page);
  await goTab(page, "Terminal");
  await expect(page.getByRole("log").locator("div")).toHaveCount(0);
  await goTab(page, "Objectifs");
  await expect(page.locator('li[data-done="true"]')).toHaveCount(0);
  await page.getByRole("link", { name: "← Missions" }).click();
  await expect(card(page).getByRole("link", { name: "Commencer" })).toBeVisible();
  await expect(card(page).getByText("En cours")).toHaveCount(0);
});
