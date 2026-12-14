import { expect, test } from "./fixtures";
import { card, expectAllOpen, goMissions, goTab, missionReady, openMissions, run, startMission } from "./helpers";

test("compte neuf : la mission 1 s'ouvre directement (carte et adresse tapée), sans l'initiation", async ({ page }) => {
  await openMissions(page);
  await expectAllOpen(page, ["Premier contact", "La boulangerie en ligne", "Le serveur oublié"]);

  // Adresse tapée directement : la mission s'affiche (plus de retour à l'accueil).
  await page.goto("/missions/boulangerie");
  await missionReady(page, "boulangerie");

  // Sa sauvegarde est acceptée.
  const saved = await page.request.put("/api/missions/boulangerie/run", { data: { actions: [] } });
  expect(saved.status()).toBe(200);
});

const USERS = "/etc/webapp/users.conf";
const README = "/var/www/html/gestion/LISEZMOI.txt";
const SITE = "/etc/apache2/sites-enabled/000-default.conf";
const BACKUP = "/var/www/html/sauvegardes/site-config.bak";

test("mission 1 par la sauvegarde exposée, puis correction validée", async ({ page }) => {
  await openMissions(page);
  await startMission(page, "La boulangerie en ligne", "boulangerie");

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
  await expect(panel.getByRole("status")).toContainText("Correction validée", { timeout: 15_000 });
  await expect(panel.getByText(/\+90 XP : 75 pour la correction, 15 pour le renforcement/)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();

  // Page Missions : 150 XP de base + 75 de correction + 15 de renforcement (nouveau mot de passe robuste).
  await goMissions(page);
  await expect(card(page, "La boulangerie en ligne").getByText(/^240 \/ \d+ XP$/)).toBeVisible();
});
