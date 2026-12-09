import { expect, type Page } from "@playwright/test";

export type Tab = "Mission" | "Terminal" | "Objectifs" | "Correction";

/** Carte d'une mission sur l'accueil, retrouvée par son titre. */
export const card = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) });

/** Sur mobile (< 1024 px), un seul panneau est visible : on bascule d'onglet. */
export async function goTab(page: Page, name: Tab) {
  const tab = page.getByRole("tab", { name });
  if (await tab.isVisible()) await tab.click();
}

/**
 * Tape une ligne dans le terminal. Hors programme interactif, le champ s'appelle « Commande » ; pendant
 * ftp ou ssh, il porte la question posée (« Réponse demandée : … » ou « Mot de passe demandé : … »).
 */
export async function type(page: Page, label: string, line: string) {
  // Next garde les pages précédentes (masquées) en cache : on ne vise que le champ visible.
  const input = page.getByLabel(label, { exact: true }).locator("visible=true");
  await input.fill(line);
  await input.press("Enter");
  // Le champ change de nom quand la question change : on le retrouve par son rôle dans le terminal.
  await expect(page.getByLabel(/^(Commande$|Réponse demandée : |Mot de passe demandé : )/).locator("visible=true")).toHaveValue("");
}

export const run = (page: Page, command: string) => type(page, "Commande", command);
