import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const cmd = (line: string) => ({ type: "cmd", line });

/** Parties réussies des missions précédentes, sauvegardées par l'API (le serveur rejoue les commandes). */
const PREREQUISITES: [string, ReturnType<typeof cmd>[]][] = [
  [
    "initiation",
    [
      "cat mission.txt",
      "nmap 10.10.0.10",
      "curl http://10.10.0.10/",
      'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
      "submit CYBERLAB{premier_contact_reussi}",
    ].map(cmd),
  ],
  [
    "boulangerie",
    [
      "curl http://10.10.1.10/gestion/LISEZMOI.txt",
      'curl -d "identifiant=admin&motdepasse=admin123" http://10.10.1.10/gestion/connexion.php',
      "submit CYBERLAB{fournil_grand_ouvert}",
    ].map(cmd),
  ],
];

const card = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) });

// Sur mobile (< 1024 px), un seul panneau est visible : on bascule d'onglet.
async function goTab(page: Page, name: "Mission" | "Terminal") {
  const tab = page.getByRole("tab", { name });
  if (await tab.isVisible()) await tab.click();
}

/**
 * Tape une ligne dans le terminal. Hors programme interactif, le champ s'appelle « Commande » ; pendant
 * ftp ou ssh, il porte la question posée (« Réponse demandée : … » ou « Mot de passe demandé : … »).
 */
async function type(page: Page, label: string, line: string) {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(line);
  await input.press("Enter");
  // Le champ change de nom quand la question change : on le retrouve par son rôle dans le terminal.
  await expect(page.getByLabel(/^(Commande$|Réponse demandée : |Mot de passe demandé : )/)).toHaveValue("");
}

const VSFTPD = "/etc/vsftpd.conf";
const KEYS = "/home/deploy/.ssh/authorized_keys";
const SSHD = "/etc/ssh/sshd_config";
const PASSWORDS = "/etc/cyberlab/passwords";

test("mission 2 par la clé oubliée dans le FTP anonyme, puis correction validée", async ({ page }) => {
  for (const [id, actions] of PREREQUISITES) {
    const res = await page.request.put(`/api/missions/${id}/run`, { data: { actions } });
    expect(res.ok(), `${id} : ${res.status()}`).toBe(true);
  }
  await page.goto("/");
  await card(page, "Le serveur oublié").getByRole("link", { name: "Commencer" }).click();
  await expect(page).toHaveURL(/\/missions\/serveur-oublie$/);
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();

  await goTab(page, "Terminal");
  const log = page.getByRole("log");
  await type(page, "Commande", "ftp 10.10.3.10");
  await type(page, "Réponse demandée : Name (10.10.3.10:recrue):", "anonymous");
  await type(page, "Mot de passe demandé : Password:", "moi@kali");
  await expect(log).toContainText("230 Login successful.");
  await type(page, "Réponse demandée : ftp>", "get pub/notes-migration.txt");
  await type(page, "Réponse demandée : ftp>", "get pub/old/deploy_id_ed25519");
  await expect(log).toContainText("150 Opening BINARY mode data connection for deploy_id_ed25519");
  await type(page, "Réponse demandée : ftp>", "bye");
  await type(page, "Commande", "ssh -i deploy_id_ed25519 deploy@10.10.3.10");
  await type(page, "Réponse demandée : Are you sure you want to continue connecting (yes/no/[fingerprint])?", "yes");
  await expect(log).toContainText("Welcome to Ubuntu 20.04.6 LTS");
  await type(page, "Commande", "cat flag.txt");
  await expect(log).toContainText("CYBERLAB{cle_sous_le_paillasson}");
  await type(page, "Commande", "submit CYBERLAB{cle_sous_le_paillasson}");

  await goTab(page, "Mission");
  const debrief = page.getByRole("region", { name: "Mission accomplie" });
  await expect(debrief).toContainText("Ancienne clé SSH oubliée dans le FTP anonyme");
  await expect(debrief).toContainText("Il reste 1 chemin : Mot de passe prévisible");
  await debrief.getByRole("button", { name: "Corriger la faille" }).click();
  const panel = page.getByRole("region", { name: "Corriger la faille" });
  const editor = (path: string) => panel.getByRole("textbox", { name: `Fichier ${path}` });
  const open = (name: RegExp) => panel.getByRole("button", { name }).click();

  // FTP anonyme fermé, ancienne clé retirée, mots de passe refusés par sshd : le FTP accepte encore deploy.
  await open(/vsftpd\.conf/);
  await expect(editor(VSFTPD)).toContainText("anonymous_enable=YES");
  await editor(VSFTPD).fill("listen=NO\nlisten_ipv6=YES\nanonymous_enable=NO\nlocal_enable=YES\npam_service_name=vsftpd\n");
  await open(/authorized_keys/);
  await expect(editor(KEYS)).toContainText("deploy@ancien-serveur");
  const team = (await editor(KEYS).innerText()).split("\n").find((l) => l.includes("equipe-it@poste-admin"))!;
  await editor(KEYS).fill(`${team}\n`);
  await open(/sshd_config/);
  await editor(SSHD).fill("PubkeyAuthentication yes\nPasswordAuthentication no\n");
  await panel.getByRole("button", { name: "Vérifier ma correction" }).click();
  await expect(panel.getByRole("alert")).toContainText("Correction refusée");
  await expect(panel).toContainText("FTP accepte le mot de passe « Deploy2023! » pour « deploy »");

  // Nouveau mot de passe pour deploy, compte du NAS inchangé.
  await open(/passwords/);
  await expect(editor(PASSWORDS)).toContainText("deploy:Deploy2023!");
  await editor(PASSWORDS).fill("deploy:Falaise-Tram-Orbite-73!\nsauvegarde:Archives-Nas-58!rk\n");
  await panel.getByRole("button", { name: "Vérifier ma correction" }).click();
  await expect(panel.getByRole("status")).toContainText("Correction validée");
  await expect(panel.getByText(/\+150 XP : 125 pour la correction, 25 pour le renforcement/)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();

  // Accueil : 250 XP de base + 150 de correction et de renforcement.
  await page.getByRole("link", { name: "← Missions" }).click();
  await expect(card(page, "Le serveur oublié").getByText("400 XP", { exact: true })).toBeVisible();
});
