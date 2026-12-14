import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { missionReady, run } from "./helpers";

/**
 * Sections redimensionnables (au-dessus de `lg`) : Atelier (fichiers | code | sortie) et mission (zone
 * principale | panneau latéral). Projet « desktop » : 1280 × 720, disposition `xl`.
 */

const STORAGE = "cyberlab:panneaux:";
const REM = 16;

/** Taille rendue d'un panneau (largeur, ou hauteur pour un panneau empilé). */
async function size(page: Page, id: string, axis: "width" | "height" = "width") {
  return page.locator(`#${id}`).evaluate((el, a) => el.getBoundingClientRect()[a], axis);
}

/** Glisse la poignée de `dx`, `dy` pixels à la souris. */
async function drag(page: Page, handle: Locator, dx: number, dy = 0) {
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 12 });
  await page.mouse.up();
}

async function openAtelier(page: Page) {
  await page.goto("/atelier");
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();
  await expect(page.getByRole("button", { name: "exemples/bonjour.py", exact: true })).toBeVisible();
}

async function openMission(page: Page) {
  await page.goto("/missions/initiation");
  await missionReady(page, "initiation");
}

/** Rapport de contraste WCAG entre deux couleurs CSS `rgb(…)`. */
function contrast(a: string, b: string) {
  const lum = (rgb: string) => {
    const [r, g, bl] = rgb
      .match(/\d+(\.\d+)?/g)!
      .slice(0, 3)
      .map((v) => {
        const c = Number(v) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test.describe("ordinateur", () => {
  // Au-dessus de `lg` (1024 px) : le projet « desktop » (la tablette en hauteur, 810 px, reste en onglets).
  test.skip(({ viewport }) => (viewport?.width ?? 1280) < 1024, "redimensionnement : ordinateur seulement");

  test("mission : glisser, rechargement, double-clic, clavier ; le terminal suit sa zone", async ({ page }) => {
    await openMission(page);
    const handle = page.getByRole("separator", { name: "Redimensionner le panneau latéral" });
    await expect(handle).toBeVisible();

    // Défaut : la largeur de la mise en page en CSS (26 rem en `xl`).
    expect(await size(page, "panneau-lateral")).toBeCloseTo(26 * REM, 0);

    // Glisser vers la gauche agrandit le panneau latéral.
    await drag(page, handle, -150);
    const dragged = await size(page, "panneau-lateral");
    expect(dragged).toBeGreaterThan(26 * REM + 140);
    expect(dragged).toBeLessThan(26 * REM + 160);

    // La taille survit au rechargement.
    await page.reload();
    await missionReady(page, "initiation");
    expect(Math.abs((await size(page, "panneau-lateral")) - dragged)).toBeLessThanOrEqual(2);

    // Double-clic : retour au défaut, et la taille mémorisée est oubliée.
    await handle.dblclick();
    await expect.poll(() => size(page, "panneau-lateral")).toBeCloseTo(26 * REM, 0);
    expect(await page.evaluate((k) => localStorage.getItem(k), `${STORAGE}mission`)).toBeNull();
    await page.reload();
    await missionReady(page, "initiation");
    expect(await size(page, "panneau-lateral")).toBeCloseTo(26 * REM, 0);

    // Clavier : flèches quand la poignée a le focus (focus visible).
    await handle.focus();
    await expect(handle).toBeFocused();
    await expect(handle).toHaveAttribute("data-separator", "focus");
    const outline = await handle.evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).not.toBe("none");
    const before = await size(page, "panneau-lateral");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => size(page, "panneau-lateral")).toBeGreaterThan(before + 10);

    // Terminal : sortie longue, puis zone principale réduite au minimum (40 %) : pas de défilement
    // horizontal, lignes renvoyées à la ligne, bas du journal toujours visible.
    await run(page, "cat mission.txt");
    await run(page, "nmap 10.10.0.10");
    const log = page.getByRole("log", { name: "Sortie du terminal" });
    await expect(log).toContainText("open");
    await page.setViewportSize({ width: 1024, height: 768 });
    await drag(page, handle, -2000);
    // Au moins ~40 colonnes de terminal (largeur utile du journal / largeur d'un caractère).
    const columns = await log.evaluate((el) => {
      const probe = document.createElement("span");
      probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
      probe.textContent = "0".repeat(100);
      el.appendChild(probe);
      const char = probe.getBoundingClientRect().width / 100;
      probe.remove();
      return el.clientWidth / char;
    });
    expect(columns).toBeGreaterThanOrEqual(40);
    expect(await size(page, "panneau-lateral")).toBeGreaterThan(16 * REM);
    await expect.poll(() => log.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const metrics = await log.evaluate((el) => ({ x: el.scrollWidth - el.clientWidth, bottom: el.scrollHeight - el.scrollTop - el.clientHeight }));
    expect(metrics.x).toBeLessThanOrEqual(0);
    expect(metrics.bottom).toBeLessThanOrEqual(4);
    // Puis l'inverse : panneau latéral au minimum (16 rem).
    await drag(page, handle, 3000);
    expect(await size(page, "panneau-lateral")).toBeGreaterThanOrEqual(16 * REM - 1);
    const after = await log.evaluate((el) => ({ x: el.scrollWidth - el.clientWidth, bottom: el.scrollHeight - el.scrollTop - el.clientHeight }));
    expect(after.x).toBeLessThanOrEqual(0);
    expect(after.bottom).toBeLessThanOrEqual(4);
    // La page elle-même ne défile jamais.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("Atelier `xl` : fichiers et sortie redimensionnables, mémorisés, double-clic, clavier", async ({ page }) => {
    await openAtelier(page);
    const files = page.getByRole("separator", { name: "Redimensionner la bibliothèque" });
    const output = page.getByRole("separator", { name: "Redimensionner la sortie" });
    await expect(output).toHaveAttribute("aria-orientation", "vertical");

    // Défauts : fichiers 18 rem, sortie 40 % de la zone de travail (à droite).
    expect(await size(page, "panneau-fichiers")).toBeCloseTo(18 * REM, 0);
    const work = await size(page, "panneau-travail");
    expect((await size(page, "panneau-sortie")) / work).toBeCloseTo(0.4, 1);

    await drag(page, files, 100);
    await drag(page, output, -120);
    const filesWidth = await size(page, "panneau-fichiers");
    const outputWidth = await size(page, "panneau-sortie");
    expect(filesWidth).toBeGreaterThan(18 * REM + 90);
    expect(outputWidth / (await size(page, "panneau-travail"))).toBeGreaterThan(0.45);

    await page.reload();
    await expect(page.locator("[data-hydrated=true]")).toBeVisible();
    expect(Math.abs((await size(page, "panneau-fichiers")) - filesWidth)).toBeLessThanOrEqual(2);
    expect(Math.abs((await size(page, "panneau-sortie")) - outputWidth)).toBeLessThanOrEqual(2);

    // Double-clic sur la poignée des fichiers : seulement son groupe revient au défaut.
    await files.dblclick();
    await expect.poll(() => size(page, "panneau-fichiers")).toBeCloseTo(18 * REM, 0);
    const outputRatio = (await size(page, "panneau-sortie")) / (await size(page, "panneau-travail"));
    expect(outputRatio).toBeGreaterThan(0.45);
    await output.dblclick();
    await expect.poll(async () => (await size(page, "panneau-sortie")) / (await size(page, "panneau-travail"))).toBeCloseTo(0.4, 1);

    // Clavier.
    await output.focus();
    const before = await size(page, "panneau-sortie");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => size(page, "panneau-sortie")).toBeGreaterThan(before + 5);

    // Minimums : fichiers 12 rem, code 30 %, sortie 15 %.
    await drag(page, files, -1000);
    expect(await size(page, "panneau-fichiers")).toBeGreaterThanOrEqual(12 * REM - 1);
    await drag(page, output, -2000);
    expect((await size(page, "panneau-code")) / (await size(page, "panneau-travail"))).toBeGreaterThanOrEqual(0.29);
    await drag(page, output, 3000);
    expect((await size(page, "panneau-sortie")) / (await size(page, "panneau-travail"))).toBeGreaterThanOrEqual(0.14);
  });

  test("Atelier : chaque disposition (`lg` sortie en bas, `xl` à droite) garde ses propres tailles", async ({ page }) => {
    await openAtelier(page);
    const output = page.getByRole("separator", { name: "Redimensionner la sortie" });
    await drag(page, output, -150);
    const xlRatio = (await size(page, "panneau-sortie")) / (await size(page, "panneau-travail"));
    expect(xlRatio).toBeGreaterThan(0.5);

    // `lg` (1100 px) : sortie en bas, à sa taille par défaut (pas celle de `xl`).
    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(output).toHaveAttribute("aria-orientation", "horizontal");
    await expect
      .poll(async () => (await size(page, "panneau-sortie", "height")) / (await size(page, "panneau-travail", "height")))
      .toBeCloseTo(0.4, 1);
    await drag(page, output, 0, -100);
    const lgRatio = (await size(page, "panneau-sortie", "height")) / (await size(page, "panneau-travail", "height"));
    expect(lgRatio).toBeGreaterThan(0.5);

    // Retour en `xl` : les tailles de `xl`.
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(output).toHaveAttribute("aria-orientation", "vertical");
    await expect.poll(async () => (await size(page, "panneau-sortie")) / (await size(page, "panneau-travail"))).toBeCloseTo(xlRatio, 2);
    const saved = await page.evaluate((p) => [localStorage.getItem(`${p}atelier-lg`), localStorage.getItem(`${p}atelier-xl`)], STORAGE);
    expect(saved.every((v) => v !== null)).toBe(true);
  });

  test("tailles enregistrées absurdes : tailles par défaut ou bornées, jamais une zone à 0", async ({ page }) => {
    await page.addInitScript((p) => {
      localStorage.setItem(`${p}mission`, '{"panneau-principal":100,"panneau-lateral":0}');
      localStorage.setItem(`${p}atelier-xl`, "{pas du json");
    }, STORAGE);
    await openMission(page);
    expect(await size(page, "panneau-lateral")).toBeCloseTo(26 * REM, 0);
    await openAtelier(page);
    expect(await size(page, "panneau-fichiers")).toBeCloseTo(18 * REM, 0);

    // Valeurs valides mais hors des minimums de cet écran : bornées.
    await page.addInitScript((p) => {
      localStorage.setItem(`${p}mission`, '{"panneau-principal":5,"panneau-lateral":95}');
      localStorage.setItem(`${p}atelier-xl`, '{"panneau-fichiers":2,"panneau-travail":98,"panneau-code":97,"panneau-sortie":3}');
    }, STORAGE);
    await openMission(page);
    expect(await size(page, "panneau-principal")).toBeGreaterThanOrEqual(26 * REM - 1);
    await openAtelier(page);
    expect(await size(page, "panneau-fichiers")).toBeGreaterThanOrEqual(12 * REM - 1);
    expect((await size(page, "panneau-sortie")) / (await size(page, "panneau-travail"))).toBeGreaterThanOrEqual(0.14);
  });

  test("thème clair : la poignée reste visible", async ({ page }) => {
    await openMission(page);
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "clair"));
    const handle = page.getByRole("separator", { name: "Redimensionner le panneau latéral" });
    const [line, background] = await handle.evaluate((el) => [
      getComputedStyle(el.firstElementChild!).backgroundColor,
      getComputedStyle(document.body).backgroundColor,
    ]);
    expect(contrast(line, background), `${line} sur ${background}`).toBeGreaterThanOrEqual(3);
  });
});

test("téléphone et tablette en hauteur : aucune poignée, onglets présents", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) >= 1024, "sous `lg` seulement");
  await openMission(page);
  await expect(page.getByRole("tablist")).toBeVisible();
  await expect(page.getByRole("separator")).toHaveCount(0);
  await page.goto("/atelier");
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Sections de l'Atelier" })).toBeVisible();
  await expect(page.getByRole("separator")).toHaveCount(0);
});
