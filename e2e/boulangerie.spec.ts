import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const INITIATION = [
  "cat mission.txt",
  "nmap 10.10.0.10",
  "curl http://10.10.0.10/",
  'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
  "submit CYBERLAB{premier_contact_reussi}",
].map((line) => ({ type: "cmd", line }));

const card = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) });

/** Réussit l'initiation par l'API de sauvegarde (le serveur rejoue les commandes). */
async function completeInitiation(page: Page) {
  const res = await page.request.put("/api/missions/initiation/run", { data: { actions: INITIATION } });
  expect(res.ok(), `initiation : ${res.status()}`).toBe(true);
  expect(await res.json()).toMatchObject({ captured: true });
}

// Sur mobile (< 1024 px), un seul panneau est visible : on bascule d'onglet.
async function goTab(page: Page, name: "Mission" | "Terminal" | "Objectifs" | "Correction") {
  const tab = page.getByRole("tab", { name });
  if (await tab.isVisible()) await tab.click();
}

async function run(page: Page, command: string) {
  const input = page.getByLabel("Commande");
  await input.fill(command);
  await input.press("Enter");
  await expect(input).toHaveValue("");
}

test("mission 1 verrouillée tant que l'initiation n'est pas réussie : carte et redirection", async ({ page }) => {
  await page.goto("/");
  const locked = card(page, "La boulangerie en ligne");
  await expect(locked.getByText("Réussis d'abord : Premier contact")).toBeVisible();
  await expect(locked.getByRole("link")).toHaveCount(0);

  // Adresse tapée directement : retour à l'accueil.
  await page.goto("/missions/boulangerie");
  await expect(page).toHaveURL(/\/$/);
  await expect(card(page, "Premier contact").getByRole("link", { name: "Commencer" })).toBeVisible();

  // La sauvegarde d'une mission verrouillée est refusée.
  const refused = await page.request.put("/api/missions/boulangerie/run", { data: { actions: [] } });
  expect(refused.status()).toBe(403);

  await completeInitiation(page);
  await page.reload();
  await expect(card(page, "La boulangerie en ligne").getByRole("link", { name: "Commencer" })).toBeVisible();
  await expect(card(page, "La boulangerie en ligne").getByText(/Réussis d'abord/)).toHaveCount(0);
});

const USERS = "/etc/webapp/users.conf";
const README = "/var/www/html/gestion/LISEZMOI.txt";
const SITE = "/etc/apache2/sites-enabled/000-default.conf";
const BACKUP = "/var/www/html/sauvegardes/site-config.bak";

test("mission 1 par la sauvegarde exposée, puis correction validée", async ({ page }) => {
  await completeInitiation(page);
  await page.goto("/");
  await card(page, "La boulangerie en ligne").getByRole("link", { name: "Commencer" }).click();
  await expect(page).toHaveURL(/\/missions\/boulangerie$/);
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();

  await goTab(page, "Terminal");
  await run(page, "curl http://10.10.1.10/");
  await run(page, "curl http://10.10.1.10/sauvegardes/");
  await expect(page.getByRole("log")).toContainText("Index of /sauvegardes");
  await run(page, "curl http://10.10.1.10/sauvegardes/site-config.bak");
  await expect(page.getByRole("log")).toContainText("martin:Chouquette1987");
  await run(page, 'curl -d "identifiant=martin&motdepasse=Chouquette1987" http://10.10.1.10/gestion/connexion.php');
  await run(page, "submit CYBERLAB{fournil_grand_ouvert}");

  await goTab(page, "Mission");
  const debrief = page.getByRole("region", { name: "Mission accomplie" });
  await expect(debrief).toContainText("Sauvegarde de configuration exposée");
  await expect(debrief).toContainText("Il reste 1 chemin : Identifiants par défaut");
  await debrief.getByRole("button", { name: "Corriger la faille" }).click();
  const panel = page.getByRole("region", { name: "Corriger la faille" });
  const editor = (path: string) => panel.getByRole("textbox", { name: `Fichier ${path}` });
  const open = (name: RegExp) => panel.getByRole("button", { name }).click();

  // Liste désactivée seulement : la sauvegarde reste téléchargeable et les mots de passe marchent.
  await open(/000-default\.conf/);
  await expect(editor(SITE)).toContainText("Options +Indexes");
  await editor(SITE).fill("<VirtualHost *:80>\n<Directory /var/www/html>\nOptions -Indexes\n</Directory>\n</VirtualHost>\n");
  await panel.getByRole("button", { name: "Vérifier ma correction" }).click();
  await expect(panel.getByRole("alert")).toContainText("Correction refusée");

  // Comptes, notes d'installation et sauvegarde.
  await open(/users\.conf/);
  await editor(USERS).fill("martin:Velo-Lagune-Orage-29!\n");
  await open(/LISEZMOI\.txt/);
  await editor(README).fill("");
  await open(/site-config\.bak/);
  await editor(BACKUP).fill("");
  await panel.getByRole("button", { name: "Vérifier ma correction" }).click();
  await expect(panel.getByRole("status")).toContainText("Correction validée");
  await expect(panel.getByText(/\+90 XP : 75 pour la correction, 15 pour le renforcement/)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();

  // Accueil : 150 XP de base + 75 de correction + 15 de renforcement (nouveau mot de passe robuste).
  await page.getByRole("link", { name: "← Missions" }).click();
  await expect(card(page, "La boulangerie en ligne").getByText("240 XP", { exact: true })).toBeVisible();
});
