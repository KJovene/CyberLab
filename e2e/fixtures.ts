import { randomUUID } from "node:crypto";
import { test as base, expect } from "@playwright/test";

export { expect };

export type Account = { username: string; email: string; password: string };

/**
 * `page` authentifiée : chaque test crée un compte unique via l'API Better Auth.
 * `page.request` partage les cookies du contexte : le cookie de session sert ensuite au navigateur.
 */
export const test = base.extend<{ account: Account }>({
  account: async ({}, provide) => {
    const id = randomUUID().replaceAll("-", "").slice(0, 12);
    await provide({ username: `e2e_${id}`, email: `e2e-${id}@example.test`, password: `mot-de-passe-${id}` });
  },
  page: async ({ page, account, baseURL }, provide) => {
    const res = await page.request.post("/api/auth/sign-up/email", {
      data: { name: account.username, ...account },
      headers: { origin: baseURL ?? "" },
    });
    expect(res.ok(), `inscription e2e : ${res.status()} ${await res.text()}`).toBe(true);
    await provide(page);
  },
});
