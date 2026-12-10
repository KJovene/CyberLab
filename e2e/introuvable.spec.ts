import { expect, test } from "./fixtures";
import { expectNoPageScroll } from "./helpers";

for (const path of ["/missions/inconnue", "/nulle-part"]) {
  test(`${path} : page introuvable en français (404), retour aux missions`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "Page introuvable" })).toBeVisible();
    await expectNoPageScroll(page, path);
    await page.getByRole("link", { name: "Retour aux missions" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: "CyberLab" })).toBeVisible();
  });
}
