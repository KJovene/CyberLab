import { randomUUID } from "node:crypto";
import { anonymousTest as test, expect } from "./fixtures";
import { card, goTab, run, type } from "./helpers";

// XP attendus (scoring.ts) : initiation 100 + 50 correction + 10 renforcement ; boulangerie 150 + 75
// correction + 15 renforcement (mot de passe robuste) ; serveur oublié 250 + 125 correction + 25 renforcement.
// Total 800 : Pentesteur (800), Expert à 1500.
const TOTAL_XP = 160 + 240 + 400;

test("campagne complète : initiation, boulangerie, serveur oublié, reprise distante", async ({ page }) => {
  test.slow();
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));

  const id = randomUUID().replaceAll("-", "").slice(0, 12);
  const account = { username: `e2e_${id}`, email: `e2e-${id}@example.test`, password: `mot-de-passe-${id}` };
  await page.goto("/inscription");
  const form = page.locator("form").filter({ has: page.getByLabel("Pseudo") });
  await expect(form.getByRole("button", { name: "Créer mon compte" })).toBeEnabled();
  await form.getByLabel("Pseudo").fill(account.username);
  await form.getByLabel("E-mail").fill(account.email);
  await form.getByLabel("Mot de passe", { exact: true }).fill(account.password);
  await form.getByLabel("Confirmation du mot de passe").fill(account.password);
  await form.getByRole("button", { name: "Créer mon compte" }).click();
  await expect(page.getByRole("heading", { name: "CyberLab" })).toBeVisible();
  await expect(page.getByText("0 XP", { exact: true })).toBeVisible();
  await expect(card(page, "La boulangerie en ligne").getByText("Réussis d'abord : Premier contact")).toBeVisible();

  const open = async (title: string, slug: string) => {
    await card(page, title).getByRole("link", { name: "Commencer" }).click();
    await expect(page).toHaveURL(new RegExp(`/missions/${slug}$`));
    // Next garde les pages précédentes (masquées) en cache : seule la page visible compte.
    await expect(page.locator("[data-hydrated=true]:visible")).toHaveCount(1);
    await goTab(page, "Terminal");
  };
  const fixPanel = async () => {
    await goTab(page, "Mission");
    const debrief = page.getByRole("region", { name: "Mission accomplie" });
    await debrief.getByRole("button", { name: "Corriger la faille" }).click();
    const panel = page.getByRole("region", { name: "Corriger la faille" });
    return {
      panel,
      editor: (path: string) => panel.getByRole("textbox", { name: `Fichier ${path}` }),
      open: (name: RegExp) => panel.getByRole("button", { name }).click(),
      validate: async (bonus: RegExp) => {
        await panel.getByRole("button", { name: "Vérifier ma correction" }).click();
        await expect(panel.getByRole("status")).toContainText("Correction validée");
        await expect(panel.getByText(bonus)).toBeVisible();
        await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();
      },
    };
  };
  const home = async () => {
    await page.getByRole("link", { name: "← Missions" }).click();
    await expect(page).toHaveURL(/\/$/);
  };

  // 1. Initiation + correction.
  await open("Premier contact", "initiation");
  for (const c of [
    "cat mission.txt",
    "nmap 10.10.0.10",
    "curl http://10.10.0.10/",
    'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
    "submit CYBERLAB{premier_contact_reussi}",
  ]) await run(page, c);
  let fix = await fixPanel();
  await fix.editor("/var/www/html/index.html").fill("<!DOCTYPE html>\n<h1>Studio Pixel</h1>\n");
  await fix.open(/users\.conf/);
  await fix.editor("/etc/webapp/users.conf").fill("webadmin:Lanterne-Corail-58!\n");
  await fix.validate(/\+60 XP/);
  await home();
  await expect(card(page, "Premier contact").getByText("160 XP", { exact: true })).toBeVisible();

  // 2. Boulangerie débloquée.
  await expect(card(page, "La boulangerie en ligne").getByText(/Réussis d'abord/)).toHaveCount(0);
  await open("La boulangerie en ligne", "boulangerie");
  await run(page, "curl http://10.10.1.10/sauvegardes/");
  await run(page, "curl http://10.10.1.10/sauvegardes/site-config.bak");
  await expect(page.getByRole("log")).toContainText("martin:Chouquette1987");
  await run(page, 'curl -d "identifiant=martin&motdepasse=Chouquette1987" http://10.10.1.10/gestion/connexion.php');
  await run(page, "submit CYBERLAB{fournil_grand_ouvert}");
  fix = await fixPanel();
  await fix.open(/000-default\.conf/);
  await fix.editor("/etc/apache2/sites-enabled/000-default.conf").fill("<VirtualHost *:80>\n<Directory /var/www/html>\nOptions -Indexes\n</Directory>\n</VirtualHost>\n");
  await fix.open(/users\.conf/);
  await fix.editor("/etc/webapp/users.conf").fill("martin:Velo-Lagune-Orage-29!\n");
  await fix.open(/LISEZMOI\.txt/);
  await fix.editor("/var/www/html/gestion/LISEZMOI.txt").fill("");
  await fix.open(/site-config\.bak/);
  await fix.editor("/var/www/html/sauvegardes/site-config.bak").fill("");
  await fix.validate(/\+90 XP/);
  await home();
  await expect(card(page, "La boulangerie en ligne").getByText("240 XP", { exact: true })).toBeVisible();

  // 3. Serveur oublié : jusqu'à la session ssh, puis rechargement.
  await expect(card(page, "Le serveur oublié").getByText(/Réussis d'abord/)).toHaveCount(0);
  await open("Le serveur oublié", "serveur-oublie");
  const log = page.getByRole("log");
  await type(page, "Commande", "ftp 10.10.3.10");
  await type(page, "Réponse demandée : Name (10.10.3.10:recrue):", "anonymous");
  await type(page, "Mot de passe demandé : Password:", "moi@kali");
  await type(page, "Réponse demandée : ftp>", "get pub/notes-migration.txt");
  await type(page, "Réponse demandée : ftp>", "get pub/old/deploy_id_ed25519");
  await type(page, "Réponse demandée : ftp>", "bye");
  await type(page, "Commande", "ssh -i deploy_id_ed25519 deploy@10.10.3.10");
  await type(page, "Réponse demandée : Are you sure you want to continue connecting (yes/no/[fingerprint])?", "yes");
  await expect(log).toContainText("Welcome to Ubuntu 20.04.6 LTS");
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();

  await page.reload();
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();
  await goTab(page, "Terminal");
  await expect(page.getByLabel("Commande").locator("xpath=preceding-sibling::span")).toHaveText("deploy@srv-sauvegarde:~$");
  await type(page, "Commande", "cat flag.txt");
  await expect(log).toContainText("CYBERLAB{cle_sous_le_paillasson}");
  await type(page, "Commande", "submit CYBERLAB{cle_sous_le_paillasson}");
  fix = await fixPanel();
  await fix.open(/vsftpd\.conf/);
  await fix.editor("/etc/vsftpd.conf").fill("listen=NO\nlisten_ipv6=YES\nanonymous_enable=NO\nlocal_enable=YES\npam_service_name=vsftpd\n");
  await fix.open(/authorized_keys/);
  const keys = fix.editor("/home/deploy/.ssh/authorized_keys");
  const team = (await keys.innerText()).split("\n").find((l) => l.includes("equipe-it@poste-admin"))!;
  await keys.fill(`${team}\n`);
  await fix.open(/sshd_config/);
  await fix.editor("/etc/ssh/sshd_config").fill("PubkeyAuthentication yes\nPasswordAuthentication no\n");
  await fix.open(/passwords/);
  await fix.editor("/etc/cyberlab/passwords").fill("deploy:Falaise-Tram-Orbite-73!\nsauvegarde:Archives-Nas-58!rk\n");
  await fix.validate(/\+150 XP/);
  await home();

  // Bilan : trois missions terminées, XP exacte, rang.
  for (const title of ["Premier contact", "La boulangerie en ligne", "Le serveur oublié"]) {
    await expect(card(page, title).getByText(/✓ Terminée/)).toBeVisible();
  }
  await expect(card(page, "Le serveur oublié").getByText("400 XP", { exact: true })).toBeVisible();
  await expect(page.getByText(`${TOTAL_XP} XP`, { exact: true })).toBeVisible();
  await expect(page.getByText("Pentesteur", { exact: true })).toBeVisible();
  await expect(page.getByText("Encore 700 XP pour devenir Expert")).toBeVisible();

  expect(errors.filter((e) => /hydrat/i.test(e)), "erreurs d'hydratation").toEqual([]);
});
