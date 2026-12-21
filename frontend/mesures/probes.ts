/** Chronomètres posés dans la page. Identiques pour les deux applications, dont l'écran de mission a les mêmes repères. */
import type { Page } from "@playwright/test";

declare global {
  interface Window {
    /** Moment où la mission est jouable et peinte, depuis le début de la navigation. */
    readyAt: Promise<number>;
    /** Prépare la mesure de la prochaine commande, dont la sortie contient `output`. */
    timeCommand(output: string): void;
    commandTime: Promise<{ updated: number; painted: number }>;
  }
}

/** À appeler avant d'ouvrir la page. */
export async function installProbes(page: Page): Promise<void> {
  await page.addInitScript(() => {
    /** Après la prochaine image : `requestAnimationFrame` la précède, le message suivant la suit. */
    const afterPaint = () =>
      new Promise<number>((resolve) => {
        requestAnimationFrame(() => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = () => resolve(performance.now());
          port2.postMessage(null);
        });
      });
    /** Premier changement de la page après lequel `isDone` est vrai. */
    const domChange = (isDone: () => boolean) =>
      new Promise<number>((resolve) => {
        const observer = new MutationObserver(() => {
          if (!isDone()) return;
          observer.disconnect();
          resolve(performance.now());
        });
        observer.observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-hydrated"] });
      });

    window.readyAt = domChange(() => document.querySelector("[data-hydrated=true]") !== null).then(afterPaint);
    window.timeCommand = (output) => {
      const log = document.querySelector("[role=log]");
      const count = () => (log?.textContent ?? "").split(output).length;
      const before = count();
      window.commandTime = new Promise((resolve) => {
        const start = (event: KeyboardEvent) => {
          if (event.key !== "Enter") return;
          window.removeEventListener("keydown", start, true);
          const startedAt = performance.now();
          void domChange(() => count() > before).then(async (updatedAt) => {
            resolve({ updated: updatedAt - startedAt, painted: (await afterPaint()) - startedAt });
          });
        };
        window.addEventListener("keydown", start, true);
      });
    };
  });
}

/** Tape `line` dans le terminal affiché ; durées depuis la touche Entrée. */
export async function timeCommand(page: Page, line: string, output: string): Promise<{ updated: number; painted: number }> {
  const input = page.getByLabel("Commande", { exact: true });
  await input.fill(line);
  await page.evaluate((text) => window.timeCommand(text), output);
  await input.press("Enter");
  return page.evaluate(() => window.commandTime);
}
