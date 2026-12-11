import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { expectNoPageScroll, fakeKeyboard, goTab, run, setKeyboard, startMission } from "./helpers";

/** Captures relues à la main (barre de touches du terminal au-dessus du clavier). */
const SHOTS = process.env.E2E_SHOTS_DIR ?? "test-results";

const bar = (page: Page) => page.getByRole("toolbar", { name: "Touches du terminal" }).locator("visible=true");
const command = (page: Page) => page.getByLabel("Commande", { exact: true }).locator("visible=true");
const blurs = (page: Page) => page.evaluate(() => (window as unknown as { blurs: number }).blurs);

/** Initiation ouverte, onglet Terminal, champ focalisé ; compte ses pertes de focus. */
async function focusedTerminal(page: Page) {
  await page.goto("/");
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
