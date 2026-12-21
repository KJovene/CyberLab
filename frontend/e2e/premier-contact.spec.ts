import { expect, test } from "./fixtures.ts";
import { ALREADY_PLAYED, doneObjectives, goTab, MISSION, missionReady, saveStatus, SOLUTION, submitSignIn, terminal, type } from "./helpers.ts";

test("connexion, reprise d'une partie à moitié faite, réussite et rechargement", async ({ page, alice, database }) => {
  database.deleteCompletion(alice);
  await page.goto(MISSION);
  await expect(page).toHaveURL(/\/connexion\?retour=/);
  await submitSignIn(page, { ...alice, password: "mauvais-mot-de-passe" });
  await expect(page.getByRole("alert")).toHaveText("E-mail ou mot de passe incorrect.");
  await submitSignIn(page, alice);
  await expect(page).toHaveURL(MISSION);
  await missionReady(page);

  await goTab(page, "Objectifs");
  await expect(doneObjectives(page)).toHaveCount(3);
  await goTab(page, "Terminal");
  for (const line of ALREADY_PLAYED) await expect(terminal(page)).toContainText(line);
  for (const line of SOLUTION.slice(3)) await type(page, line);
  await expect(terminal(page)).toContainText("Mission accomplie");
  // Le serveur a rejoué la partie et retenu la réussite.
  await expect.poll(() => database.completion(alice)).toEqual({ xp: 100, paths: ["commentaire-html"] });
  await expect(saveStatus(page)).toHaveText("Sauvegardé");

  await page.reload();
  await missionReady(page);
  await goTab(page, "Terminal");
  await expect(terminal(page)).toContainText("Mission accomplie");
  await goTab(page, "Objectifs");
  await expect(doneObjectives(page)).toHaveCount(5);
  expect(database.lines(alice)).toEqual(SOLUTION);
});

test("un indice demandé est conservé", async ({ page, alice, database }) => {
  await page.goto(MISSION);
  await submitSignIn(page, alice);
  await missionReady(page);
  const askHint = page.getByRole("button", { name: "Demander un indice" });
  const hint = page.getByRole("status", { name: "Dernier indice" });

  await goTab(page, "Objectifs");
  await askHint.click();
  await expect(hint).toContainText("Indice 1/3 – Te connecter à l'espace d'administration");
  await expect(saveStatus(page)).toHaveText("Sauvegardé");
  expect(database.actions(alice)?.at(-1)).toEqual({ type: "hint" });

  // Le premier indice compte encore : le suivant est le deuxième.
  await page.reload();
  await missionReady(page);
  await goTab(page, "Objectifs");
  await askHint.click();
  await expect(hint).toContainText("Indice 2/3");
});
