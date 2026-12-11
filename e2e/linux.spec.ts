import { expect, test } from "./fixtures";
import { card, expectAllOpen, expectNoPageScroll, goHome, goTab, isPhone, run, startMission } from "./helpers";

const LINUX = ["Premiers pas sur le poste", "Les journaux du serveur", "Droits et comptes"];

test("parcours Bases Linux : ouvert d'emblée ; « Les journaux du serveur » jouée jusqu'au débrief", async ({ page }) => {
  await page.goto("/");
  // Compte neuf : les trois missions du parcours se commencent directement.
  await expectAllOpen(page, LINUX);
  for (const title of LINUX) await expect(card(page, title).getByText("Linux", { exact: true })).toBeVisible();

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

  // Accueil : la mission est terminée, un chemin sur deux.
  await goHome(page);
  const c = card(page, "Les journaux du serveur");
  await expect(c.getByText(/✓ Terminée/)).toBeVisible();
  await expect(c.getByText("100 XP", { exact: true })).toBeVisible();
  await expect(c.getByText("Chemins trouvés : 1/2")).toBeVisible();
});
