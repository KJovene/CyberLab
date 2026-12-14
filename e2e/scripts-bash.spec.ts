import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { expectNoPageScroll, missionReady, openMissions, run, runSaved, startMission } from "./helpers";

/**
 * Scripts bash écrits dans l'onglet Code d'une mission : copiés dans ~/scripts de la machine du joueur
 * (action `file-write`, rejouée par le serveur), rendus exécutables et lancés dans le terminal.
 */
const SCRIPT = '#!/bin/bash\n# Vérifie les machines données en arguments\nfor h in "$@"; do\nping -c1 $h > /dev/null && echo "$h ok"\ndone\n';

/** Mobile : onglet ; ordinateur : bascule Terminal/Code. */
async function go(page: Page, name: "Terminal" | "Code") {
  const tab = page.getByRole("tab", { name });
  if (await tab.isVisible()) await tab.click();
  else await page.getByRole("button", { name, exact: true }).click();
}

const log = (page: Page) => page.getByRole("log");
const code = (page: Page) => page.getByRole("region", { name: "Code" });

test("script bash : écrit dans l'onglet Code, enregistré, chmod +x, exécuté, restauré au rechargement", async ({ page }, info) => {
  test.setTimeout(120_000);
  await openMissions(page);
  await startMission(page, "Premier contact", "initiation");

  // Nouveau fichier verif.sh dans l'onglet Code.
  await go(page, "Code");
  const files = page.getByRole("button", { name: "Fichiers", exact: true });
  if (await files.isVisible()) await files.click();
  await page.getByRole("button", { name: "Nouveau fichier" }).click();
  const name = page.getByLabel("Nom du nouveau fichier");
  await name.fill("verif.sh");
  await name.press("Enter");
  const editor = page.getByRole("textbox", { name: "Code de verif.sh" });
  await expect(editor).toBeVisible();
  // Barre de symboles du shell sur écran tactile.
  if (info.project.name !== "desktop") await expect(page.getByRole("button", { name: "Barre verticale (tube)" })).toBeVisible();
  await editor.fill(SCRIPT);

  // Enregistré dans la bibliothèque, puis copié dans la machine de la mission (sauvegarde de la partie).
  const copied = page.waitForResponse((r) => {
    const req = r.request();
    if (req.method() !== "PUT" || new URL(r.url()).pathname !== "/api/missions/initiation/run" || !r.ok()) return false;
    const actions = (JSON.parse(req.postData() ?? "{}") as { actions?: { type: string; path?: string }[] }).actions ?? [];
    return actions.some((a) => a.type === "file-write" && a.path === "verif.sh");
  });
  await expect(code(page).getByRole("status", { name: "Enregistrement" })).toHaveText("Enregistré", { timeout: 10_000 });
  await expect(code(page).getByText("Copié dans ta machine")).toBeVisible();
  await copied;
  await expectNoPageScroll(page, "onglet Code (script bash)");
  await page.screenshot({ path: `test-results/scripts-bash-code-${info.project.name}.png`, animations: "disabled" });

  // Dans le terminal : refusé sans le droit d'exécution, puis chmod +x et exécution.
  await go(page, "Terminal");
  await run(page, "./scripts/verif.sh");
  await expect(log(page)).toContainText("bash: ./scripts/verif.sh: Permission denied");
  await run(page, "chmod +x scripts/verif.sh");
  // Ligne unique : la sauvegarde attendue est bien celle qui la contient.
  const saved = runSaved(page, "initiation", "./scripts/verif.sh 10.10.0.10 10.10.0.99");
  await run(page, "./scripts/verif.sh 10.10.0.10 10.10.0.99");
  await expect(log(page)).toContainText("10.10.0.10 ok");
  await saved;
  await expectNoPageScroll(page, "terminal après le script");

  // Rechargement : la partie est rejouée (fichier, droits et sortie restaurés).
  await page.reload();
  await missionReady(page, "initiation");
  await go(page, "Terminal");
  await expect(log(page)).toContainText("10.10.0.10 ok");
  await run(page, "ls -l scripts");
  await expect(log(page)).toContainText(/-rwxr-xr-x 1 recrue recrue \d+ \w+ +\d+ \d\d:\d\d verif\.sh/);
  await run(page, "bash scripts/verif.sh 10.10.0.10 10.10.0.10 | wc -l");
  await expect(log(page).locator("div").last()).toHaveText("2");
  await go(page, "Code");
  // Le premier fichier de la bibliothèque s'ouvre ; sur mobile, la liste revient avec « Fichiers ».
  await expect(page.getByRole("textbox", { name: /^Code de / })).toBeVisible();
  if (await files.isVisible()) await files.click();
  await page.getByRole("button", { name: "verif.sh", exact: true }).click();
  await expect(code(page).getByText("Copié dans ta machine")).toBeVisible();
});
