import { randomUUID } from "node:crypto";
import { test as base, expect, type Page } from "@playwright/test";

export { expect };

export type Account = { username: string; email: string; password: string };

/**
 * Le badge de `next dev` (et sa pastille d'erreurs) est posé en bas à gauche, sur les onglets de l'écran
 * de mission du téléphone : il intercepterait les clics. Il n'existe pas en production. Next réécrit
 * l'attribut `style` du badge : une règle `!important`, gardée dans le document, l'emporte.
 */
export async function hideNextDevOverlay(page: Page) {
  await page.addInitScript(() => {
    const style = document.createElement("style");
    style.textContent = "nextjs-portal { display: none !important; }";
    const keep = () => {
      if (!style.isConnected && document.documentElement) document.documentElement.append(style);
    };
    keep();
    new MutationObserver(keep).observe(document, { childList: true, subtree: true });
  });
}

/** `page` sans compte (inscription et connexion faites par le test), badge de développement masqué. */
export const anonymousTest = base.extend({
  page: async ({ page }, provide) => {
    await hideNextDevOverlay(page);
    await provide(page);
  },
});

/**
 * `page` authentifiée : chaque test crée un compte unique via l'API Better Auth.
 * `page.request` partage les cookies du contexte : le cookie de session sert ensuite au navigateur.
 */
export const test = anonymousTest.extend<{ account: Account }>({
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
