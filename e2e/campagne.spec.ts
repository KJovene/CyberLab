import { anonymousTest as test, expect } from "./fixtures";
import {
  card,
  expectAllOpen,
  goHome,
  goMissions,
  goTab,
  INITIATION_SOLUTION,
  missionReady,
  missionsReady,
  newAccount,
  parcoursCard,
  run,
  runSaved,
  signUp,
  startMission,
  type,
} from "./helpers";

// XP attendus (scoring.ts) : initiation 100 + 50 correction + 10 renforcement ; boulangerie 150 + 75
// correction + 15 renforcement (mot de passe robuste) ; serveur oublié 250 + 125 correction + 25 renforcement.
// Total 800 : Pentesteur (800). Expert (1500) est à portée des missions actuelles (1 819 XP au plus, parcours
// Bases Linux compris) : l'accueil annonce l'XP qui manque, pas « D'autres missions arriveront ».
const TOTAL_XP = 160 + 240 + 400;

test("campagne complète : initiation, boulangerie, serveur oublié, reprise distante", async ({ page }) => {
  test.slow();
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));

  await signUp(page, newAccount());
  await expect(page.getByText("0 XP", { exact: true }).locator("visible=true")).toBeVisible();
  // Compte neuf : l'accueil désigne « Premiers pas » comme point de départ, rien à reprendre.
  await expect(parcoursCard(page, "Premiers pas").getByText("Commence ici")).toBeVisible();
  await expect(parcoursCard(page, "Premiers pas").getByRole("link", { name: "Commencer : Premier contact" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Reprendre" })).toHaveCount(0);
  // Toutes les missions sont ouvertes, sans en réussir d'autres d'abord.
  await goMissions(page);
  await expectAllOpen(page, ["Premier contact", "La boulangerie en ligne", "Le serveur oublié"]);

  const open = async (title: string, slug: string) => {
    await startMission(page, title, slug);
    await goTab(page, "Terminal");
  };
  const debrief = page.getByRole("region", { name: "Mission accomplie" }).locator("visible=true");
  /** Débrief : XP gagnée sur la mission (même calcul que le serveur). */
  const expectXp = async (xp: number) => {
    await goTab(page, "Mission");
    await expect(debrief.getByRole("definition")).toHaveText(`${xp} XP`);
  };
  /** Débrief : « Corriger la faille (+N XP possibles) », puis le panneau de correction. */
  const fixPanel = async (possible: number) => {
    await goTab(page, "Mission");
    await debrief.getByRole("button", { name: `Corriger la faille (+${possible} XP possibles)`, exact: true }).click();
    const panel = page.getByRole("region", { name: "Corriger la faille" });
    return {
      panel,
      editor: (path: string) => panel.getByRole("textbox", { name: `Fichier ${path}` }),
      open: (name: RegExp) => panel.getByRole("button", { name }).click(),
      validate: async (bonus: RegExp) => {
        await panel.getByRole("button", { name: "Vérifier ma correction" }).click();
        // La vérification rejoue l'attaque sur un monde neuf, dans le navigateur : plus longue sur une machine
        // chargée, et en développement quand le serveur compile à la demande sous plusieurs workers.
        await expect(panel.getByRole("status")).toContainText("Correction validée", { timeout: 30_000 });
        await expect(panel.getByText(bonus)).toBeVisible();
        await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();
      },
    };
  };

  // 1. Initiation + correction.
  await open("Premier contact", "initiation");
  for (const c of INITIATION_SOLUTION) await run(page, c);
  await expectXp(100);
  let fix = await fixPanel(60);
  await fix.editor("/var/www/html/index.html").fill("<!DOCTYPE html>\n<h1>Studio Pixel</h1>\n");
  await fix.open(/users\.conf/);
  await fix.editor("/etc/webapp/users.conf").fill("webadmin:Lanterne-Corail-58!\n");
  await fix.validate(/\+60 XP/);
  await expectXp(160);
  await expect(debrief.getByRole("link", { name: "Mission suivante : La boulangerie en ligne" })).toBeVisible();
  await goMissions(page);
  const initiation = card(page, "Premier contact");
  await expect(initiation.getByText(/^160 \/ \d+ XP$/)).toBeVisible();
  await expect(initiation.getByText("Chemins trouvés : 1/1")).toBeVisible();
  await expect(initiation.getByText("Correction ✓")).toBeVisible();

  // 2. Boulangerie ; le serveur oublié reste ouvert lui aussi.
  await expectAllOpen(page, ["La boulangerie en ligne", "Le serveur oublié"]);
  await open("La boulangerie en ligne", "boulangerie");
  await run(page, "curl http://10.10.1.10/sauvegardes/");
  await run(page, "curl http://10.10.1.10/sauvegardes/site-config.bak");
  await expect(page.getByRole("log")).toContainText("martin:Chouquette1987");
  await run(page, 'curl -d "identifiant=martin&motdepasse=Chouquette1987" http://10.10.1.10/gestion/connexion.php');
  await run(page, "submit CYBERLAB{fournil_grand_ouvert}");
  fix = await fixPanel(120);
  await fix.open(/000-default\.conf/);
  await fix.editor("/etc/apache2/sites-enabled/000-default.conf").fill("<VirtualHost *:80>\n<Directory /var/www/html>\nOptions -Indexes\n</Directory>\n</VirtualHost>\n");
  await fix.open(/users\.conf/);
  await fix.editor("/etc/webapp/users.conf").fill("martin:Velo-Lagune-Orage-29!\n");
  await fix.open(/LISEZMOI\.txt/);
  await fix.editor("/var/www/html/gestion/LISEZMOI.txt").fill("");
  await fix.open(/site-config\.bak/);
  await fix.editor("/var/www/html/sauvegardes/site-config.bak").fill("");
  await fix.validate(/\+90 XP/);
  await expectXp(240);

  // 3. Serveur oublié : « Mission suivante » du débrief ; jusqu'à la session ssh, puis rechargement.
  await debrief.getByRole("link", { name: "Mission suivante : Le serveur oublié" }).click();
  await missionReady(page, "serveur-oublie");
  await goTab(page, "Terminal");
  const log = page.getByRole("log");
  await type(page, "Commande", "ftp 10.10.3.10");
  await type(page, "Réponse demandée : Name (10.10.3.10:recrue):", "anonymous");
  await type(page, "Mot de passe demandé : Password:", "moi@kali");
  await type(page, "Réponse demandée : ftp>", "get pub/notes-migration.txt");
  await type(page, "Réponse demandée : ftp>", "get pub/old/deploy_id_ed25519");
  await type(page, "Réponse demandée : ftp>", "bye");
  await type(page, "Commande", "ssh -i deploy_id_ed25519 deploy@10.10.3.10");
  // Rechargement seulement une fois la partie enregistrée jusqu'à la dernière réponse (« yes »).
  const saved = runSaved(page, "serveur-oublie", "yes");
  await type(page, "Réponse demandée : Are you sure you want to continue connecting (yes/no/[fingerprint])?", "yes");
  await expect(log).toContainText("Welcome to Ubuntu 20.04.6 LTS");
  await saved;
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();

  await page.reload();
  await missionReady(page, "serveur-oublie");
  await goTab(page, "Terminal");
  await expect(page.getByLabel("Commande", { exact: true }).locator("visible=true").locator("xpath=preceding-sibling::span")).toHaveText(
    "deploy@srv-sauvegarde:~$",
  );
  await type(page, "Commande", "cat flag.txt");
  await expect(log).toContainText("CYBERLAB{cle_sous_le_paillasson}");
  await type(page, "Commande", "submit CYBERLAB{cle_sous_le_paillasson}");
  fix = await fixPanel(175);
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
  await expectXp(400);
  // Dernière mission d'attaque : le débrief propose le parcours Bases Linux, pas encore commencé.
  await expect(debrief.getByRole("link", { name: "Mission suivante : Premiers pas sur le poste" })).toBeVisible();
  await goHome(page);

  // Accueil : « Premiers pas » terminé, « Bases Linux » à commencer, rien en cours ; XP exacte et rang.
  const premiers = parcoursCard(page, "Premiers pas");
  await expect(premiers.getByText("Terminé", { exact: true })).toBeVisible();
  await expect(premiers).toContainText("3/3 terminées");
  await expect(parcoursCard(page, "Bases Linux").getByRole("link", { name: "Commencer : Premiers pas sur le poste" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Reprendre" })).toHaveCount(0);
  await expect(page.getByText(`${TOTAL_XP} XP`, { exact: true }).locator("visible=true")).toBeVisible();
  await expect(page.getByText("Pentesteur", { exact: true }).locator("visible=true")).toBeVisible();
  // Avec le parcours Bases Linux complet (6 missions), le rang Expert (1 500 XP) est à portée des missions actuelles.
  await expect(page.getByText(`Encore ${1500 - TOTAL_XP} XP pour devenir Expert`).locator("visible=true")).toBeVisible();
  await expect(page.getByText("D'autres missions arriveront").locator("visible=true")).toHaveCount(0);

  // « Voir le parcours » : sa section de la page Missions.
  await premiers.getByRole("link", { name: "Voir le parcours" }).click();
  await expect(page).toHaveURL(/\/missions#parcours-premiers-pas$/);
  await missionsReady(page);
  await expect(page.getByRole("region", { name: "Premiers pas" })).toBeInViewport();

  // Bilan : trois missions terminées et corrigées, chemins trouvés, XP exacte.
  for (const [title, xp, paths] of [
    ["Premier contact", 160, "1/1"],
    ["La boulangerie en ligne", 240, "1/2"],
    ["Le serveur oublié", 400, "1/2"],
  ] as const) {
    const c = card(page, title);
    await expect(c.getByText(/^Terminée le/)).toBeVisible();
    // XP gagnée sur l'XP maximale de la mission.
    await expect(c.getByText(new RegExp(`^${xp} / \\d+ XP$`))).toBeVisible();
    await expect(c.getByText(`Chemins trouvés : ${paths}`)).toBeVisible();
    await expect(c.getByText("Correction ✓")).toBeVisible();
  }

  expect(errors.filter((e) => /hydrat/i.test(e)), "erreurs d'hydratation").toEqual([]);
});
