import Database from "better-sqlite3";
import { expect, test } from "./fixtures";

const E2E_DB = "./data/e2e.db";
const CORRUPT = '[{"type":"cmd","line":"cat mission.txt"},';

/** Écrit une sauvegarde illisible pour le compte (base du serveur de Playwright). */
function storeCorruptRun(email: string) {
  const db = new Database(E2E_DB);
  try {
    db.pragma("busy_timeout = 5000");
    const { id } = db.prepare("select id from user where email = ?").get(email) as { id: string };
    db.prepare(
      "insert into mission_runs (user_id, mission_id, actions, done, total, started_at, updated_at) values (?, 'initiation', ?, 1, 5, ?, ?)",
    ).run(id, CORRUPT, Date.now(), Date.now());
  } finally {
    db.close();
  }
}

const storedActions = (email: string) => {
  const db = new Database(E2E_DB, { readonly: true });
  try {
    return (
      db
        .prepare("select actions from mission_runs where user_id = (select id from user where email = ?)")
        .get(email) as { actions: string } | undefined
    )?.actions;
  } finally {
    db.close();
  }
};

test("sauvegarde illisible : état d'erreur, jamais écrasée d'office, Recommencer repart de zéro", async ({ page, account }) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const puts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT" && r.url().includes("/api/missions/")) puts.push(r.url());
  });
  storeCorruptRun(account.email);

  await page.goto("/missions/initiation");
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();
  await expect(page.getByText("Cette partie sauvegardée n'a pas pu être relue.")).toBeVisible();
  await expect(page.getByLabel("Commande")).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(puts).toEqual([]);
  expect(storedActions(account.email)).toBe(CORRUPT);

  await page.getByRole("button", { name: "Recommencer" }).click();
  await page.getByRole("button", { name: "Oui, recommencer" }).click();
  await expect(page.getByText("Cette partie sauvegardée n'a pas pu être relue.")).toBeHidden();
  const terminalTab = page.getByRole("tab", { name: "Terminal" });
  if (await terminalTab.isVisible()) await terminalTab.click();
  const input = page.getByLabel("Commande");
  await input.fill("whoami");
  await input.press("Enter");
  await expect.poll(() => storedActions(account.email)).toBe('[{"type":"cmd","line":"whoami"}]');
  // Seule erreur attendue : le journal serveur de la relecture (relayé par `next dev`).
  expect(errors.filter((e) => !e.includes("[cyberlab] Partie sauvegardée illisible"))).toEqual([]);
});
