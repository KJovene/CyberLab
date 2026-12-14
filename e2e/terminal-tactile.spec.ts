import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { expectNoPageScroll, fakeKeyboard, goTab, openMissions, run, setKeyboard, startMission } from "./helpers";

/** Captures relues à la main (barre de touches du terminal au-dessus du clavier). */
const SHOTS = process.env.E2E_SHOTS_DIR ?? "test-results";

const bar = (page: Page) => page.getByRole("toolbar", { name: "Touches du terminal" }).locator("visible=true");
const command = (page: Page) => page.getByLabel("Commande", { exact: true }).locator("visible=true");
const blurs = (page: Page) => page.evaluate(() => (window as unknown as { blurs: number }).blurs);

/** Initiation ouverte, onglet Terminal, champ focalisé ; compte ses pertes de focus. */
async function focusedTerminal(page: Page) {
  await openMissions(page);
  await startMission(page, "Premier contact", "initiation");
  await goTab(page, "Terminal");
  const input = command(page);
  await input.tap();
  await expect(input).toBeFocused();
  await input.evaluate((el) => {
    (window as unknown as { blurs: number }).blurs = 0;
    el.addEventListener("blur", () => (window as unknown as { blurs: number }).blurs++);
  });
  return input;
}

test.describe("Terminal sur écran tactile", () => {
  test.skip(({ isMobile }) => !isMobile, "barre de touches : écran tactile seulement");

  test("toucher | l'insère au curseur et laisse le focus (et le clavier) dans le champ ; Tab complète", async ({ page }) => {
    const input = await focusedTerminal(page);
    await input.fill("cat mission.txt  wc -l");
    await input.evaluate((el: HTMLInputElement) => el.setSelectionRange(16, 16));
    await bar(page).getByRole("button", { name: "Barre verticale (tube)" }).tap();
    await expect(input).toHaveValue("cat mission.txt | wc -l");
    await expect(input).toBeFocused();
    expect(await input.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(17);
    // Les touches ne prennent jamais le focus au doigt.
    await expect(bar(page).getByRole("button", { name: "Barre verticale (tube)" })).not.toBeFocused();

    await input.fill("nm");
    await bar(page).getByRole("button", { name: "Tabulation (complétion)" }).tap();
    await expect(input).toHaveValue("nmap ");
    await expect(input).toBeFocused();
    expect(await blurs(page)).toBe(0);
    // Cibles de 44 px au moins.
    for (const key of await bar(page).getByRole("button").all()) {
      const box = (await key.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
  });

  test("téléphone de 375 px : les 14 touches tiennent en deux rangées, cibles de 44 px", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await focusedTerminal(page);
    const keys = await bar(page).getByRole("button").all();
    expect(keys).toHaveLength(14);
    const boxes = await Promise.all(keys.map(async (k) => (await k.boundingBox())!));
    expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBe(2);
    for (const box of boxes) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await expect(bar(page).getByRole("button", { name: "Interrompre (Ctrl+C)" })).toHaveText("^C");
  });

  test("clavier ouvert : la barre se pose dessus, la ligne de saisie juste au-dessus, sans défilement de page ; refermé : à sa place", async ({
    page,
  }, info) => {
    await fakeKeyboard(page);
    const input = await focusedTerminal(page);
    await run(page, "cat mission.txt");
    await input.tap();
    const atRest = (await bar(page).boundingBox())!;
    const rowAtRest = (await input.locator("xpath=..").boundingBox())!;

    await setKeyboard(page, 320);
    const visibleBottom = await page.evaluate(() => window.visualViewport!.height);
    await expect.poll(async () => (await bar(page).boundingBox())?.y).toBeLessThan(atRest.y);
    const floating = (await bar(page).boundingBox())!;
    expect(Math.abs(floating.y + floating.height - visibleBottom)).toBeLessThanOrEqual(1);
    // La ligne de saisie reste visible, au-dessus de la barre ; le journal la suit (dernière ligne visible).
    const row = input.locator("xpath=..");
    await expect.poll(async () => (await row.boundingBox())!.y + (await row.boundingBox())!.height).toBeLessThanOrEqual(floating.y + 1);
    expect((await row.boundingBox())!.y).toBeGreaterThanOrEqual(0);
    await expect(page.getByRole("log").locator("visible=true").locator("div").last()).toBeInViewport();
    await expectNoPageScroll(page, "clavier ouvert");
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // Toucher une touche dans cette position : insérée, focus gardé.
    await bar(page).getByRole("button", { name: "Dollar (variable)" }).tap();
    await expect(input).toHaveValue("$");
    await expect(input).toBeFocused();
    expect(await blurs(page)).toBe(0);
    await page.screenshot({ path: `${SHOTS}/terminal-clavier-${info.project.name}.png`, animations: "disabled" });

    await setKeyboard(page, 0);
    await expect.poll(async () => (await bar(page).boundingBox())?.y).toBe(atRest.y);
    await expect.poll(async () => (await row.boundingBox())?.y).toBe(rowAtRest.y);
  });

  test("clavier ouvert, invite de mot de passe puis retour au shell : la ligne de saisie reste collée au-dessus de la barre", async ({ page }) => {
    await fakeKeyboard(page);
    const input = await focusedTerminal(page);
    await setKeyboard(page, 320);
    await expect(bar(page).getByRole("button")).toHaveCount(14);
    const row = page.getByRole("log").locator("visible=true").locator("xpath=following-sibling::label");
    /** Écart entre le bas de la ligne de saisie et le haut de la barre flottante (0 : collées). */
    const gap = async () => (await bar(page).boundingBox())!.y - ((await row.boundingBox())!.y + (await row.boundingBox())!.height);
    await expect.poll(gap).toBeGreaterThanOrEqual(-1);
    await expect.poll(gap).toBeLessThanOrEqual(1);

    // Invite de mot de passe : une seule touche, barre d'une rangée ; la ligne de saisie redescend sur elle.
    await run(page, "ssh admin@10.10.0.10");
    const answer = page.getByLabel(/^Réponse demandée : /).locator("visible=true");
    await answer.fill("yes");
    await answer.press("Enter");
    await expect(page.getByLabel(/^Mot de passe demandé : /).locator("visible=true")).toBeFocused();
    await expect(bar(page).getByRole("button")).toHaveCount(1);
    await expect.poll(gap).toBeGreaterThanOrEqual(-1);
    await expect.poll(gap).toBeLessThanOrEqual(1);

    // Retour au shell : deux rangées, la barre ne couvre pas la ligne de saisie.
    await bar(page).getByRole("button", { name: "Interrompre (Ctrl+C)" }).tap();
    await expect(input).toBeFocused();
    await expect(bar(page).getByRole("button")).toHaveCount(14);
    await expect.poll(gap).toBeGreaterThanOrEqual(-1);
    await expect.poll(gap).toBeLessThanOrEqual(1);
    await expectNoPageScroll(page, "clavier ouvert");
  });

  test("écran court, clavier ouvert, beaucoup de suggestions : la ligne de saisie n'est jamais rognée, les suggestions défilent", async ({
    page,
  }) => {
    await fakeKeyboard(page);
    const input = await focusedTerminal(page);
    await run(page, "mkdir gros");
    await run(page, "cd gros");
    await run(page, "touch f{001..060}");
    await input.tap();
    // Écran court : 344 px visibles au-dessus du clavier (iPhone 14, clavier de 320 px), sur tablette aussi.
    // En dessous, l'en-tête de l'écran ne laisse plus la place : un vrai navigateur fait alors glisser la
    // zone visible (le clavier simulé ne le fait pas).
    await setKeyboard(page, (await page.evaluate(() => window.innerHeight)) - 344);
    await expect.poll(async () => (await bar(page).boundingBox())?.y ?? 0).toBeGreaterThan(0);
    await input.fill("cat f");
    await input.press("Tab");
    const chips = page.getByRole("group", { name: "Suggestions" }).locator("visible=true");
    await expect(chips).toBeVisible();
    const row = input.locator("xpath=..");
    const floating = (await bar(page).boundingBox())!;
    await expect.poll(async () => (await row.boundingBox())!.y + (await row.boundingBox())!.height).toBeLessThanOrEqual(floating.y + 1);
    const box = (await row.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    // Ligne entière : sa hauteur naturelle (au moins celle du champ de 44 px).
    expect(box.height).toBeGreaterThanOrEqual(40);
    await expect(input).toBeInViewport({ ratio: 1 });
    // Les suggestions, rognées par la place restante, défilent ; elles ne chevauchent pas la ligne.
    const c = (await chips.boundingBox())!;
    expect(c.y + c.height).toBeLessThanOrEqual(box.y + 1);
    expect(await chips.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await expectNoPageScroll(page, "clavier ouvert, suggestions");
  });

  test("invite de mot de passe (ssh) : pas de symboles, seulement Ctrl+C, qui abandonne l'invite", async ({ page }) => {
    const input = await focusedTerminal(page);
    await run(page, "ssh admin@10.10.0.10");
    const answer = page.getByLabel(/^Réponse demandée : /).locator("visible=true");
    await answer.fill("yes");
    await answer.press("Enter");
    const password = page.getByLabel(/^Mot de passe demandé : /).locator("visible=true");
    await expect(password).toHaveAttribute("type", "password");
    await expect(bar(page).getByRole("button")).toHaveCount(1);
    await expect(bar(page).getByRole("button", { name: "Barre verticale (tube)" })).toHaveCount(0);
    await bar(page).getByRole("button", { name: "Interrompre (Ctrl+C)" }).tap();
    await expect(input).toBeVisible();
    await expect(input).toBeFocused();
    await expect(bar(page).getByRole("button")).toHaveCount(14);
  });
});

test("ordinateur (pointeur fin) : la barre de touches du terminal n'est pas affichée", async ({ page, isMobile }) => {
  test.skip(isMobile, "ordinateur seulement");
  await openMissions(page);
  await startMission(page, "Premier contact", "initiation");
  await goTab(page, "Terminal");
  await expect(command(page)).toBeVisible();
  await expect(page.getByRole("toolbar", { name: "Touches du terminal" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Barre verticale (tube)" })).toBeHidden();
});
