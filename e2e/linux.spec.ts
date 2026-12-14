import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { card, expectAllOpen, expectNoPageScroll, goMissions, goTab, isPhone, openMissions, run, runSaved, startMission } from "./helpers";

const LINUX = ["Premiers pas sur le poste", "Les journaux du serveur", "Droits et comptes", "Processus et services", "Transformer des données", "Automatiser"];

test("parcours Bases Linux : ouvert d'emblée ; « Les journaux du serveur » jouée jusqu'au débrief", async ({ page }) => {
  await openMissions(page);
  // Compte neuf : les six missions du parcours se commencent directement.
  await expectAllOpen(page, LINUX);
  for (const title of LINUX) await expect(card(page, title).getByText("Linux et système", { exact: true })).toBeVisible();

  await startMission(page, "Les journaux du serveur", "linux-journaux");
  await goTab(page, "Terminal");
  const log = page.getByRole("log");
  await run(page, "cat ticket.txt");
  await expect(log).toContainText("TICKET #2417");
  await run(page, "tail -n 5 /var/log/auth.log");
  await expect(log).toContainText("srv-web");
  // Le classement des adresses, en un seul tube, enregistré pour Sophie.
  await run(page, `grep "Failed password" /var/log/auth.log | awk '{print $(NF-3)}' | sort | uniq -c | sort -rn > classement.txt`);
  await run(page, "head -3 classement.txt");
  await expect(log).toContainText(/112 198\.51\.100\.73\s+103 203\.0\.113\.18\s+96 192\.0\.2\.144/);
  // Pas une machine de l'atelier : grep ne trouve rien dans l'inventaire.
  await run(page, "grep 198.51.100.73 inventaire.txt");
  await run(page, "submit 198.51.100.73");
  await expect(log).toContainText("[+] Flag valide ! Mission accomplie.");
  await expectNoPageScroll(page, "terminal après la capture");

  await goTab(page, "Mission");
  const debrief = page.getByRole("region", { name: "Mission accomplie" }).locator("visible=true");
  await expect(debrief).toContainText("100 XP");
  await expect(debrief).toContainText("Le classement tiré du journal en un seul tube");
  await expect(debrief).toContainText("Il reste 1 chemin : Analyse par étapes");
  await expect(debrief).toContainText("COMMANDES À RETENIR");
  // Pas de faille à corriger dans le parcours Bases Linux : ni bouton ni onglet Correction.
  await expect(debrief.getByRole("button", { name: /Corriger la faille/ })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Correction" })).toHaveCount(0);
  if (isPhone(page)) await expect(page.getByRole("tab", { name: "Objectifs" })).toBeVisible();
  await expect(debrief.getByRole("link", { name: "Mission suivante : Droits et comptes" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Sauvegardé" })).toBeVisible();
  await expectNoPageScroll(page, "débrief");

  // Page Missions : la mission est terminée, un chemin sur deux.
  await goMissions(page);
  const c = card(page, "Les journaux du serveur");
  await expect(c.getByText(/^Terminée le/)).toBeVisible();
  await expect(c.getByText(/^100 \/ \d+ XP$/)).toBeVisible();
  await expect(c.getByText("Chemins trouvés : 1/2")).toBeVisible();
});

/** Script de la mission « Automatiser », tel que le joueur l'écrit dans l'onglet Code. */
const VERIF = `#!/bin/bash
# Teste chaque machine d'une liste avec ping
liste=$1
for machine in $(cat $liste); do
  ping -c 1 $machine > /dev/null || echo $machine
done > ~/rapport.txt
echo "Vérification terminée : $(wc -l < ~/rapport.txt) machine(s) injoignable(s)"
`;

/** Mobile : onglet ; ordinateur : bascule Terminal/Code. */
async function terminalOrCode(page: Page, name: "Terminal" | "Code") {
  const tab = page.getByRole("tab", { name });
  if (await tab.isVisible()) await tab.click();
  else await page.getByRole("button", { name, exact: true }).click();
}

test("« Automatiser » jouée de bout en bout : script écrit dans l'onglet Code, chmod +x, lancé, réponse", async ({ page }, info) => {
  test.setTimeout(120_000);
  await openMissions(page);
  await startMission(page, "Automatiser", "linux-script");
  const log = page.getByRole("log");
  await terminalOrCode(page, "Terminal");
  await run(page, "cat ticket.txt");
  await expect(log).toContainText("TICKET #2460");
  await run(page, "ping -c 1 poste-sophie");
  await expect(log).toContainText("64 bytes from poste-sophie (192.168.10.21)");

  // Le script, écrit dans l'onglet Code, arrive dans ~/scripts/verif.sh (action file-write, sauvegardée).
  await terminalOrCode(page, "Code");
  // Mission Linux : l'onglet Code s'ouvre sur l'exemple bash (les autres missions, sur l'exemple Python).
  await expect(page.getByRole("textbox", { name: "Code de exemples/bonjour.sh" })).toBeVisible();
  const files = page.getByRole("button", { name: "Fichiers", exact: true });
  if (await files.isVisible()) await files.click();
  await page.getByRole("button", { name: "Nouveau fichier" }).click();
  const name = page.getByLabel("Nom du nouveau fichier");
  await name.fill("verif.sh");
  await name.press("Enter");
  const editor = page.getByRole("textbox", { name: "Code de verif.sh" });
  await expect(editor).toBeVisible();
  await editor.fill(VERIF);
  const copied = page.waitForResponse((r) => {
    const req = r.request();
    if (req.method() !== "PUT" || new URL(r.url()).pathname !== "/api/missions/linux-script/run" || !r.ok()) return false;
    const actions = (JSON.parse(req.postData() ?? "{}") as { actions?: { type: string; path?: string }[] }).actions ?? [];
    return actions.some((a) => a.type === "file-write" && a.path === "verif.sh");
  });
  const code = page.getByRole("region", { name: "Code" });
  await expect(code.getByRole("status", { name: "Enregistrement" })).toHaveText("Enregistré", { timeout: 10_000 });
  await expect(code.getByText("Copié dans ta machine")).toBeVisible();
  await copied;
  await expectNoPageScroll(page, "onglet Code (Automatiser)");

  // Au terminal : refusé sans le droit d'exécution, puis chmod +x et lancement avec la liste.
  await terminalOrCode(page, "Terminal");
  await run(page, "./scripts/verif.sh machines.txt");
  await expect(log).toContainText("bash: ./scripts/verif.sh: Permission denied");
  await run(page, "chmod +x scripts/verif.sh");
  await run(page, "./scripts/verif.sh machines.txt");
  await expect(log).toContainText("Vérification terminée : 1 machine(s) injoignable(s)");
  await run(page, "cat rapport.txt");
  await expect(log.locator("div").last()).toHaveText("borne-wifi-rdc");
  const saved = runSaved(page, "linux-script", "submit borne-wifi-rdc");
  await run(page, "submit borne-wifi-rdc");
  await expect(log).toContainText("[+] Flag valide ! Mission accomplie.");
  await saved;
  await expectNoPageScroll(page, "terminal après la capture (Automatiser)");

  await goTab(page, "Mission");
  const debrief = page.getByRole("region", { name: "Mission accomplie" }).locator("visible=true");
  await expect(debrief).toContainText("150 XP");
  await expect(debrief).toContainText("Rapport écrit par un script exécuté");
  await expect(debrief).toContainText("Il reste 1 chemin : Boucle à l'invite");
  await expect(debrief).toContainText("COMMANDES À RETENIR");
  await expect(page.getByRole("tab", { name: "Correction" })).toHaveCount(0);
  await expectNoPageScroll(page, "débrief (Automatiser)");
  await page.screenshot({ path: `test-results/linux-automatiser-${info.project.name}.png`, animations: "disabled" });

  // Page Missions : terminée, un chemin sur deux.
  await goMissions(page);
  const c = card(page, "Automatiser");
  await expect(c.getByText(/^Terminée le/)).toBeVisible();
  await expect(c.getByText("Chemins trouvés : 1/2")).toBeVisible();
});
