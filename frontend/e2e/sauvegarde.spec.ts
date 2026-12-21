import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { ALREADY_PLAYED, askRestart, doneObjectives, goTab, holdNextSave, MISSION, missionReady, openMission, restartOver, saveStatus, signIn, submitSignIn, terminal, type } from "./helpers.ts";

/**
 * Le joueur revient à l'onglet de sa mission. L'événement est envoyé par le test : un navigateur piloté considère
 * tous ses onglets comme affichés, et n'en prévient donc aucun.
 */
const comeBack = async (page: Page) => {
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
};

test("réseau coupé puis rétabli : la sauvegarde repart seule", async ({ page, context, alice, database }) => {
  await openMission(page, alice);
  await context.setOffline(true);
  await type(page, "whoami");
  await expect(saveStatus(page)).toHaveText("Sauvegarde impossible pour l'instant. Nouvel essai automatique.");
  await type(page, "cat mission.txt");
  expect(database.lines(alice)).toEqual(ALREADY_PLAYED);

  await context.setOffline(false);
  await expect(saveStatus(page)).toHaveText("Sauvegardé");
  expect(database.lines(alice)).toEqual([...ALREADY_PLAYED, "whoami", "cat mission.txt"]);
});

test("session expirée : reconnexion dans un autre onglet, puis retour sur la mission sans rien perdre", async ({ page, context, alice, database }) => {
  await openMission(page, alice);
  database.deleteSessions(alice);
  await type(page, "whoami");
  await expect(saveStatus(page)).toContainText("Ta session a expiré");
  expect(database.lines(alice)).toEqual(ALREADY_PLAYED);

  const opening = context.waitForEvent("page");
  await page.getByRole("link", { name: "reconnecte-toi dans un nouvel onglet" }).click();
  const login = await opening;
  // Un lien d'ici rouvrirait la mission : cette seconde copie, plus ancienne, écraserait la première.
  await expect(login.getByLabel("E-mail")).toBeVisible();
  await expect(login.getByRole("link")).toHaveCount(0);
  await submitSignIn(login, alice);
  await expect(login.getByRole("status")).toContainText("Tu es reconnecté. Reviens à l'onglet de ta mission");
  await expect(login.getByRole("link")).toHaveCount(0);

  await comeBack(page);
  await expect(saveStatus(page)).toHaveText("Sauvegardé");
  await expect(terminal(page)).toContainText("whoami");
  expect(database.lines(alice)).toEqual([...ALREADY_PLAYED, "whoami"]);
});

test("« Recommencer » pendant une sauvegarde lente : l'ancienne partie ne revient pas", async ({ page, context, alice, database }) => {
  await openMission(page, alice);
  const release = await holdNextSave(context);
  const deletions: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "DELETE") deletions.push(request.url());
  });
  await type(page, "whoami");
  await askRestart(page);
  await expect(page.getByRole("button", { name: "Oui, recommencer" })).toBeDisabled();
  expect(deletions, "l'effacement attend la sauvegarde partie avant lui").toEqual([]);

  release();
  await restartOver(page);
  expect(deletions).toHaveLength(1);
  expect(database.actions(alice)).toBeNull();
  await goTab(page, "Terminal");
  await expect(terminal(page)).toBeEmpty();
  await goTab(page, "Objectifs");
  await expect(doneObjectives(page)).toHaveCount(0);

  await goTab(page, "Terminal");
  await type(page, "cat mission.txt");
  await expect(saveStatus(page)).toHaveText("Sauvegardé");
  expect(database.lines(alice)).toEqual(["cat mission.txt"]);
});

test("un autre compte se connecte dans un second onglet : aucune partie n'est touchée", async ({ page, context, alice, database }) => {
  const zoe = database.create("zoe");
  const zoeActions = database.actions(zoe) ?? [];
  await openMission(page, alice);

  const second = await context.newPage();
  await second.goto(`/connexion?retour=${encodeURIComponent(MISSION)}&autre-compte`);
  await expect(second.getByLabel("E-mail")).toBeVisible();
  await expect(second.getByRole("link")).toHaveCount(0);
  await submitSignIn(second, zoe);
  await missionReady(second);
  await goTab(second, "Terminal");
  await type(second, "whoami");
  await expect(saveStatus(second)).toHaveText("Sauvegardé");
  // L'action d'un type inconnu, au milieu de la partie de Zoé, est toujours là.
  const zoeSaved = [...zoeActions, { type: "cmd", line: "whoami" }];
  expect(zoeActions.map((action) => action.type)).toContain("note-future");
  expect(database.actions(zoe)).toEqual(zoeSaved);

  // Dans l'onglet d'Alice, ni une commande ni « Recommencer » n'atteignent une partie.
  await type(page, "whoami");
  await expect(saveStatus(page)).toContainText("Tu es connecté avec un autre compte");
  await askRestart(page);
  await restartOver(page);
  await expect(saveStatus(page)).toContainText("Tu es connecté avec un autre compte");
  expect(database.actions(zoe)).toEqual(zoeSaved);
  expect(database.lines(alice)).toEqual(ALREADY_PLAYED);

  await page.getByRole("link", { name: "Connecte-toi avec ton compte" }).click();
  await submitSignIn(page, alice);
  await expect(page).toHaveURL(MISSION);
  await missionReady(page);
  await goTab(page, "Objectifs");
  await expect(doneObjectives(page)).toHaveCount(3);
});

test("mission quittée pendant une sauvegarde lente, puis rouverte : aucune action perdue", async ({ page, context, alice, database }) => {
  // Page précédente dans l'application, pour quitter la mission sans recharger.
  await signIn(page, alice, "/adresse-inconnue");
  await page.getByRole("link", { name: "Retour aux missions" }).click();
  await missionReady(page);
  await goTab(page, "Terminal");
  const release = await holdNextSave(context);
  await type(page, "whoami");
  await type(page, "cat mission.txt");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Page introuvable" })).toBeVisible();
  expect(database.lines(alice)).toEqual(ALREADY_PLAYED);

  await page.goForward();
  await missionReady(page);
  await goTab(page, "Terminal");
  await expect(terminal(page)).toContainText("whoami");
  release();
  const expected = [...ALREADY_PLAYED, "whoami", "cat mission.txt"];
  await expect.poll(() => database.lines(alice)).toEqual(expected);

  await type(page, "nmap 10.10.0.10");
  await expect.poll(() => database.lines(alice)).toEqual([...expected, "nmap 10.10.0.10"]);
});

test("page fermée pendant une sauvegarde lente : la dernière commande part quand même", async ({ page, context, alice, database, browserName }) => {
  test.skip(browserName === "webkit", "Safari peut abandonner cette requête : l'application fait au mieux, sans garantie à vérifier.");
  await openMission(page, alice);
  const release = await holdNextSave(context);
  await type(page, "whoami");
  await type(page, "cat mission.txt");
  await page.goto("about:blank");
  await expect.poll(() => database.lines(alice)).toEqual([...ALREADY_PLAYED, "whoami", "cat mission.txt"]);
  release();
});
