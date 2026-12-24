import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { ALREADY_PLAYED, goTab, missionReady, openMission, saveStatus, terminal, type } from "./helpers.ts";

/** Mot de passe du joueur sur sa machine simulée, puis un mot de passe faux. */
const PASSWORD = "recrue";
const WRONG = "Mauvais-secret-42";
const WRONG_LINE = { type: "cmd", line: WRONG };

const commandField = (page: Page) => page.getByLabel("Commande", { exact: true });
const passwordField = (page: Page) => page.getByLabel(/^Mot de passe demandé/);
const interruptKey = (page: Page) => page.getByRole("button", { name: "Interrompre (Ctrl+C)" });
const html = (page: Page) => page.evaluate(() => document.documentElement.outerHTML);

/** Ctrl+C : la touche de la barre sur un écran tactile, sinon le clavier. */
async function interrupt(page: Page) {
  if (await interruptKey(page).isVisible()) await interruptKey(page).tap();
  else await page.keyboard.press("Control+c");
}

/** Rappel de la dernière ligne, au doigt ou au clavier. */
async function recallLast(page: Page) {
  const key = page.getByRole("button", { name: "Historique précédent" });
  if (await key.isVisible()) await key.tap();
  else await commandField(page).press("ArrowUp");
}

async function typePassword(page: Page, password: string) {
  await passwordField(page).fill(password);
  await passwordField(page).press("Enter");
}

async function reload(page: Page) {
  await expect(saveStatus(page)).toHaveText("Sauvegardé");
  await page.reload();
  await missionReady(page);
  await goTab(page, "Terminal");
}

test("une ligne avec boucle, tube et redirection ; historique et clear", async ({ page, alice, database }) => {
  await openMission(page, alice);
  const loop = 'for i in 1 2 3; do echo "tour $i"; done | cat > tours.txt; cat < tours.txt';
  await type(page, loop);
  await expect(terminal(page)).toContainText(/tour 1\s*tour 2\s*tour 3/);
  await expect(saveStatus(page)).toHaveText("Sauvegardé");
  expect(database.lines(alice)).toEqual([...ALREADY_PLAYED, loop]);

  await type(page, "echo a; clear; echo b");
  await expect(terminal(page)).toHaveText("b");
  await type(page, "clear");
  await expect(terminal(page)).toBeEmpty();
  await recallLast(page);
  await expect(commandField(page)).toHaveValue("clear");
  // Une ligne rappelée par « ! » est gardée telle qu'elle s'exécute.
  await type(page, "!for");
  await expect(terminal(page)).toContainText("tour 3");
  await recallLast(page);
  await expect(commandField(page)).toHaveValue(loop);
  await expect(saveStatus(page)).toHaveText("Sauvegardé");
  expect(database.lines(alice).slice(-1)).toEqual([loop]);
});

test("su avec mot de passe, puis exit ; le mot de passe n'apparaît nulle part", async ({ page, alice, database }) => {
  const logged: string[] = [];
  page.on("console", (message) => logged.push(message.text()));
  await openMission(page, alice);
  await type(page, "su recrue");
  await expect(passwordField(page)).toHaveAttribute("type", "password");
  await expect(passwordField(page)).toBeFocused();

  // Faux, puis abandonné avec Ctrl+C : ni l'écran, ni la page ne le montrent.
  await passwordField(page).fill(WRONG);
  expect(await html(page)).not.toContain(WRONG);
  await passwordField(page).press("Enter");
  await expect(terminal(page)).toContainText("su: Authentication failure");
  await type(page, "su recrue");
  await passwordField(page).fill(WRONG);
  await interrupt(page);
  await expect(terminal(page)).toContainText("Password: ^C");
  await expect(commandField(page)).toBeFocused();
  await expect(commandField(page)).toHaveValue("");

  await type(page, "su recrue");
  await typePassword(page, PASSWORD);
  await expect(commandField(page)).toHaveAttribute("type", "text");
  await type(page, "echo $SHLVL-$USER");
  await expect(terminal(page)).toContainText("-recrue");
  await type(page, "exit");
  await recallLast(page);
  await expect(commandField(page)).toHaveValue("exit");
  expect(await html(page)).not.toContain(WRONG);
  expect(logged.join("\n")).not.toContain(WRONG);

  // Le journal garde tout : il se rejoue sur le serveur comme dans le navigateur.
  await expect(saveStatus(page)).toHaveText("Sauvegardé");
  const su = { type: "cmd", line: "su recrue" };
  const cmd = (line: string) => ({ type: "cmd", line });
  expect(database.actions(alice)?.slice(ALREADY_PLAYED.length)).toEqual([
    ...[su, WRONG_LINE, su, { type: "interrupt" }],
    ...[su, cmd(PASSWORD), cmd("echo $SHLVL-$USER"), cmd("exit")],
  ]);
});

test("rechargement au milieu d'un shell ouvert, puis d'un mot de passe demandé", async ({ page, alice }) => {
  await openMission(page, alice);
  await type(page, "sudo -i");
  await reload(page);
  // La sortie qui a demandé le mot de passe est loin : la saisie est masquée quand même.
  await expect(passwordField(page)).toHaveAttribute("type", "password");
  await expect(commandField(page)).toHaveCount(0);
  await typePassword(page, PASSWORD);
  await type(page, "cd /etc; X=garde");

  await reload(page);
  await expect(terminal(page)).toContainText("sudo -i");
  await type(page, 'whoami; pwd; echo "$X"');
  await expect(terminal(page)).toContainText(/root\s*\/etc\s*garde/);
  await type(page, "exit");
  await type(page, "whoami; pwd");
  await expect(terminal(page)).toContainText(/recrue\s*\/home\/recrue/);
  await expect(saveStatus(page)).toHaveText("Sauvegardé");
});

test("ligne annulée au bout de 3 secondes : montrée, jamais envoyée, et la partie continue", async ({ page, alice, database }) => {
  await openMission(page, alice);
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT") sent.push(request.url());
  });
  // L'horloge que lit le moteur avance de 10 secondes à chaque lecture.
  await page.evaluate(() => {
    let now = 0;
    performance.now = () => (now += 10_000);
  });
  await type(page, "nmap 10.10.0.10; whoami");
  await expect(terminal(page)).toContainText("nmap 10.10.0.10; whoamibash: (CyberLab) ligne annulée au bout de 3 secondes");
  await page.evaluate(() => Reflect.deleteProperty(performance, "now"));
  await type(page, "whoami");
  await expect(saveStatus(page)).toHaveText("Sauvegardé");
  expect(sent).toHaveLength(1);
  expect(database.lines(alice)).toEqual([...ALREADY_PLAYED, "whoami"]);

  await reload(page);
  await expect(terminal(page)).toContainText("whoami");
  await expect(terminal(page)).not.toContainText("annulée");
});
