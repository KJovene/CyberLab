import Database from "better-sqlite3";
import { expect, test } from "./fixtures";

const E2E_DB = "./data/e2e.db";
const DAY = 24 * 60 * 60 * 1000;

/** Fixe l'échéance de la session du compte en base (la base de test est celle du serveur de Playwright). */
function setSessionExpiry(email: string, expiresAt: number) {
  const db = new Database(E2E_DB);
  try {
    db.pragma("busy_timeout = 5000");
    const r = db
      .prepare("update session set expires_at = ? where user_id = (select id from user where email = ?)")
      .run(expiresAt, email);
    expect(r.changes).toBe(1);
  } finally {
    db.close();
  }
}

function sessionExpiry(email: string): number {
  const db = new Database(E2E_DB, { readonly: true });
  try {
    const row = db
      .prepare("select expires_at e from session where user_id = (select id from user where email = ?)")
      .get(email) as { e: number };
    return row.e;
  } finally {
    db.close();
  }
}

const sessionCookies = (res: { headersArray(): { name: string; value: string }[] }) =>
  res
    .headersArray()
    .filter((h) => h.name.toLowerCase() === "set-cookie" && /session_token=/.test(h.value))
    .map((h) => h.value);

const save = { data: { actions: [{ type: "cmd", line: "whoami" }] } };

test("la sauvegarde automatique prolonge une session de plus d'un jour, cookie compris", async ({ page, account }, info) => {
  test.skip(info.project.name !== "desktop", "Comportement serveur : un seul projet suffit.");

  // Session récente : rien à prolonger.
  const fresh = await page.request.put("/api/missions/initiation/run", save);
  expect(fresh.status()).toBe(200);
  expect(sessionCookies(fresh)).toEqual([]);

  // Session ouverte il y a deux jours (au-delà de updateAge = 1 jour) : échéance dans 5 jours.
  setSessionExpiry(account.email, Date.now() + 5 * DAY);
  const res = await page.request.put("/api/missions/initiation/run", save);
  expect(res.status()).toBe(200);
  const [cookie] = sessionCookies(res);
  expect(cookie).toMatch(/Max-Age=604800/);
  expect(sessionExpiry(account.email)).toBeGreaterThan(Date.now() + 6.9 * DAY);

  // Le navigateur garde le cookie prolongé.
  const stored = (await page.context().cookies()).find((c) => c.name.endsWith("session_token"));
  expect(stored?.expires).toBeGreaterThan(Date.now() / 1000 + 6.9 * 24 * 3600);

  // Un rendu de page (composant serveur) ne prolonge pas la base sans le cookie.
  setSessionExpiry(account.email, Date.now() + 5 * DAY);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "CyberLab" })).toBeVisible();
  expect(sessionExpiry(account.email)).toBeLessThan(Date.now() + 5.1 * DAY);
});
