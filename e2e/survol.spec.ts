import { mkdirSync, writeFileSync } from "node:fs";
import type { Page, TestInfo } from "@playwright/test";
import { anonymousTest, expect, test } from "./fixtures";
import { INITIATION_SOLUTION, missionReady, openMissions, run, saveRun, sidebar } from "./helpers";

/**
 * Audit « survol partout », à l'exécution : sur chaque page et dans chaque état atteignable, tout élément
 * visible qui se clique (liens, boutons, rôles interactifs, cases et leurs libellés, séparateurs, éléments
 * avec un gestionnaire de clic React, éléments focalisables, tout ce qui a `cursor: pointer`) est survolé à
 * la souris ; quelque chose doit changer visiblement (fond, texte, bordure, soulignement, ombre, opacité,
 * contour, tracé des icônes) sur l'élément lui-même ou un de ses descendants affichés — pas sur son parent,
 * qui pourrait réagir à sa place. Une case à cocher dans un libellé est auditée par son libellé (la zone
 * cliquable entière). Une couleur qui change trop peu (moins de 12/255 sur chaque canal une fois composée
 * sur le fond réel) ne compte pas : le survol doit se voir dans un thème sombre (`cyberlab`) comme dans un
 * thème clair (`clair`).
 *
 * Curseurs : tout élément cliquable actif, natif compris, a `cursor: pointer` (une flèche sur un bouton se
 * lit comme « pas de survol ») ; un séparateur, un curseur de redimensionnement ; un élément désactivé,
 * `cursor: not-allowed`.
 *
 * Le survol n'existe qu'avec une souris : projet « desktop » seulement (Tailwind ne l'applique que sous
 * `@media (hover: hover)` ; la tablette et le téléphone émulés sont tactiles). Les composants du
 * téléphone (tiroir, onglets, panneau de filtres) sont audités dans une fenêtre d'ordinateur étroite.
 */

const THEMES = ["cyberlab", "clair"] as const;
type Theme = (typeof THEMES)[number];

/**
 * Éléments sans survol, volontairement (sélecteur CSS → raison). À garder minimal : chaque entrée doit
 * rester vraie pour tous les thèmes.
 */
const ALLOWED: Record<string, { reason: string; cursor?: string }> = {
  // Voile sous le tiroir et sous le panneau de filtres (fenêtre étroite) : un clic à côté du panneau le
  // referme, comme partout ; le voile couvre toute la page, un survol n'aurait pas de sens.
  '[data-testid="fond-du-tiroir"], [data-testid="fond-des-filtres"]': { reason: "voile d'un panneau modal" },
  // Sortie du terminal : un clic n'importe où remet le focus sur la ligne de commande (comme un vrai
  // terminal). C'est une zone de texte (sélection possible) : curseur texte, pas de survol sur tout le terminal.
  '[role="log"][aria-label="Sortie du terminal"]': { reason: "zone de texte du terminal, focus de la ligne de commande", cursor: "text" },
};

type Candidate = {
  id: string;
  label: string;
  disabled: boolean;
  separator: boolean;
  /** Curseur de la case à cocher (ou du bouton radio) visible de l'élément, sinon `null`. */
  boxCursor: string | null;
  cursor: string;
  allowed: { reason: string; cursor?: string } | null;
};

type Failure = { page: string; theme: Theme; element: string; problem: string };

/** Repère chaque élément cliquable visible de la page (attribut `data-survol`) et le décrit. */
async function collect(page: Page, allowed: typeof ALLOWED): Promise<Candidate[]> {
  return page.evaluate((allowedSelectors) => {
    const SELECTOR = [
      "a[href]",
      "button",
      "summary",
      "input[type=checkbox]",
      "input[type=radio]",
      "label",
      "[onclick]",
      '[tabindex]:not([tabindex="-1"])',
      ...["button", "link", "tab", "radio", "checkbox", "option", "menuitem", "treeitem", "separator", "switch"].map((r) => `[role=${r}]`),
    ].join(",");
    for (const el of document.querySelectorAll("[data-survol]")) el.removeAttribute("data-survol");

    const visible = (el: Element) =>
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width >= 2 && el.getBoundingClientRect().height >= 2;
    const reactClick = (el: Element) => {
      const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
      const props = key ? (el as unknown as Record<string, Record<string, unknown>>)[key] : null;
      return !!props && ["onClick", "onMouseDown", "onPointerDown"].some((h) => typeof props[h] === "function");
    };
    /** Case dans un libellé : c'est le libellé (la zone cliquable entière) qu'on survole. */
    const labelOf = (input: HTMLInputElement) => input.closest("label") ?? (input.id ? document.querySelector(`label[for="${input.id}"]`) : null);

    const found = new Set<Element>();
    for (const el of document.querySelectorAll(SELECTOR)) {
      if (el.tagName === "LABEL" && !el.querySelector("input[type=checkbox],input[type=radio]")) {
        const target = (el as HTMLLabelElement).control;
        if (!(target instanceof HTMLInputElement) || !["checkbox", "radio"].includes(target.type)) continue;
      }
      if (el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type)) {
        const label = labelOf(el);
        if (label) {
          found.add(label);
          continue;
        }
      }
      found.add(el);
    }
    for (const el of document.querySelectorAll("body *")) {
      if (reactClick(el)) found.add(el);
      else if (getComputedStyle(el).cursor === "pointer" && el.parentElement && getComputedStyle(el.parentElement).cursor !== "pointer") found.add(el);
    }

    const out: {
      id: string;
      label: string;
      disabled: boolean;
      separator: boolean;
      boxCursor: string | null;
      cursor: string;
      allowed: { reason: string; cursor?: string } | null;
    }[] = [];
    let n = 0;
    for (const el of found) {
      if (!visible(el) || el.closest("nextjs-portal, #survol-neutre")) continue;
      const id = String(n++);
      el.setAttribute("data-survol", id);
      const role = el.getAttribute("role");
      const tag = el.tagName.toLowerCase();
      // Libellé d'une case : nom accessible de la case (aria-labelledby, sinon texte du libellé) et sa valeur
      // (tuile de thème : « Clair (clair) » plutôt que tout le texte de l'aperçu).
      const box = el instanceof HTMLInputElement ? el : el.tagName === "LABEL" ? el.querySelector<HTMLInputElement>("input[type=checkbox],input[type=radio]") : null;
      const boxName = box
        ? `${(box.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim() || box.labels?.[0]?.innerText || ""}${box.value && box.value !== "on" ? ` (${box.value})` : ""}`
        : undefined;
      const name = (el.getAttribute("aria-label") ?? el.getAttribute("title") ?? boxName ?? (el as HTMLElement).innerText ?? el.textContent ?? "")
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 60);
      const testid = el.getAttribute("data-testid");
      const where = el.closest("[aria-label], [id]");
      const context = where && where !== el ? ` dans ${where.getAttribute("aria-label") ? `« ${where.getAttribute("aria-label")} »` : `#${where.id}`}` : "";
      const disabled = (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true";
      const hit = Object.entries(allowedSelectors).find(([sel]) => el.matches(sel));
      out.push({
        id,
        label: `<${tag}${role ? ` role=${role}` : ""}${testid ? ` data-testid=${testid}` : ""}> « ${name} »${context}`,
        disabled,
        separator: role === "separator",
        // Curseur de la case visible d'un libellé (ou de la case seule) : pointeur, comme le libellé.
        boxCursor: box && visible(box) && box.getBoundingClientRect().width >= 8 ? getComputedStyle(box).cursor : null,
        cursor: getComputedStyle(el).cursor,
        allowed: hit ? hit[1] : null,
      });
    }
    return out;
  }, allowed);
}

type Snapshot = { changes: Record<string, string>; colors: Record<string, string>; outside: string[] };

/**
 * Styles visibles de l'élément et de ses descendants affichés (40 au plus) ; les couleurs
 * sont composées sur le fond réel (canevas) pour mesurer l'écart perçu. Les fonds des ancêtres (`outside`)
 * sont ceux de l'instantané « avant » : un parent qui change au survol ne compte pas pour l'élément.
 */
async function snapshot(page: Page, id: string, frozen?: string[]): Promise<Snapshot> {
  return page.evaluate(async ({ id, frozen }) => {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const el = document.querySelector(`[data-survol="${id}"]`);
    if (!el) return { changes: {}, colors: {}, outside: [] };
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const paint = (layers: string[]) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 1, 1);
      for (const c of layers) {
        ctx.fillStyle = "#000000";
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
      }
      return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(",");
    };
    /** Fonds empilés de `node` compris jusqu'à `stop` exclu (la racine si `stop` est nul). */
    const backgrounds = (node: Element | null, stop: Element | null = null) => {
      const layers: string[] = [];
      for (let n = node; n && n !== stop; n = n.parentElement) layers.unshift(getComputedStyle(n).backgroundColor);
      return layers;
    };
    const outside = frozen ?? backgrounds(el.parentElement);
    const changes: Record<string, string> = {};
    const colors: Record<string, string> = {};
    // Descendants affichés seulement (`display: none` exclu ; une opacité nulle compte : infobulle qui apparaît).
    const nodes = [el, ...[...el.querySelectorAll("*")].filter((n) => n.checkVisibility()).slice(0, 40)];
    nodes.forEach((node, i) => {
      const cs = getComputedStyle(node);
      const under = [...outside, ...(node === el ? [] : backgrounds(node.parentElement, el.parentElement))];
      const own = [...under, cs.backgroundColor];
      colors[`${i}.bg`] = paint(own);
      colors[`${i}.color`] = paint([...own, cs.color]);
      for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
        const width = parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`));
        if (width > 0) colors[`${i}.border${side}`] = paint([...under, cs.getPropertyValue(`border-${side.toLowerCase()}-color`)]);
      }
      if (node instanceof SVGElement) {
        if (cs.fill !== "none") colors[`${i}.fill`] = paint([...own, cs.fill.startsWith("url") ? "transparent" : cs.fill]);
        if (cs.stroke !== "none") colors[`${i}.stroke`] = paint([...own, cs.stroke.startsWith("url") ? "transparent" : cs.stroke]);
      }
      changes[`${i}.decoration`] = cs.textDecorationLine;
      changes[`${i}.shadow`] = cs.boxShadow;
      changes[`${i}.opacity`] = String(Math.round(parseFloat(cs.opacity) * 10));
      changes[`${i}.outline`] = cs.outlineStyle === "none" ? "none" : `${cs.outlineStyle} ${cs.outlineColor}`;
      changes[`${i}.transform`] = cs.transform;
      changes[`${i}.filter`] = cs.filter;
      changes[`${i}.backgroundImage`] = cs.backgroundImage;
      for (const pseudo of ["::before", "::after"]) {
        const ps = getComputedStyle(node, pseudo);
        if (ps.content !== "none") changes[`${i}${pseudo}`] = `${ps.backgroundColor} ${ps.opacity} ${ps.boxShadow} ${ps.borderColor}`;
      }
    });
    return { changes, colors, outside };
  }, { id, frozen });
}

/** Écart minimal (sur 255, canal le plus changé) pour qu'un changement de couleur se voie. */
const MIN_DELTA = 12;

/** Écart le plus grand entre deux instantanés ; `null` si rien ne change. */
function difference(before: Snapshot, after: Snapshot): { visible: boolean; detail: string } | null {
  for (const key of Object.keys(after.changes)) {
    if (before.changes[key] !== after.changes[key]) return { visible: true, detail: key };
  }
  let best = 0;
  let detail = "";
  for (const key of Object.keys(after.colors)) {
    const a = before.colors[key]?.split(",").map(Number);
    const b = after.colors[key].split(",").map(Number);
    if (!a) continue;
    const delta = Math.max(...a.map((v, i) => Math.abs(v - b[i])));
    if (delta > best) {
      best = delta;
      detail = key;
    }
  }
  if (best === 0) return null;
  return { visible: best >= MIN_DELTA, detail: `${detail} Δ${best}` };
}

/** Zone neutre (coin haut gauche, au-dessus de tout) : la souris y est « hors de tout élément ». */
async function addNeutralZone(page: Page) {
  await page.evaluate(() => {
    if (!document.getElementById("survol-styles")) {
      const style = document.createElement("style");
      style.id = "survol-styles";
      // Pas de transition : l'état survolé se lit tout de suite.
      style.textContent = "*, *::before, *::after { transition: none !important; animation-duration: 0s !important; }";
      document.documentElement.append(style);
    }
    if (!document.getElementById("survol-neutre")) {
      const zone = document.createElement("div");
      zone.id = "survol-neutre";
      zone.setAttribute("style", "position:fixed;left:0;top:0;width:6px;height:6px;z-index:2147483647;");
      document.documentElement.append(zone);
    }
  });
}

/** Audite la page affichée ; renvoie les éléments en défaut. `only` : sélecteur limitant l'audit (liste ouverte…). */
async function audit(page: Page, where: string, theme: Theme, options: { only?: string; skip?: string } = {}): Promise<Failure[]> {
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await addNeutralZone(page);
  await page.mouse.move(2, 2);
  const failures: Failure[] = [];
  const fail = (element: string, problem: string) => failures.push({ page: where, theme, element, problem });
  for (const c of await collect(page, ALLOWED)) {
    const loc = page.locator(`[data-survol="${c.id}"]`);
    if (options.only && !(await loc.evaluate((el, sel) => el.matches(sel) || !!el.closest(sel), options.only))) continue;
    if (options.skip && (await loc.evaluate((el, sel) => el.matches(sel) || !!el.closest(sel), options.skip))) continue;
    if (c.allowed) {
      if (c.allowed.cursor && c.cursor !== c.allowed.cursor) fail(c.label, `curseur attendu « ${c.allowed.cursor} » (${c.cursor})`);
      continue;
    }
    if (c.disabled) {
      if (c.cursor !== "not-allowed") fail(c.label, `désactivé sans curseur « not-allowed » (${c.cursor})`);
      continue;
    }
    if (!c.separator && c.cursor !== "pointer") fail(c.label, `élément cliquable sans curseur pointeur (${c.cursor})`);
    if (c.boxCursor !== null && c.boxCursor !== "pointer") fail(c.label, `case sans curseur pointeur (${c.boxCursor})`);
    if (c.separator && !/resize/.test(c.cursor)) fail(c.label, `séparateur sans curseur de redimensionnement (${c.cursor})`);

    await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    const box = await loc.boundingBox();
    if (!box) continue;
    await page.mouse.move(2, 2);
    const before = await snapshot(page, c.id);
    // Centre de l'élément, ramené dans la fenêtre (élément plus grand qu'elle).
    const viewport = page.viewportSize()!;
    const x = Math.min(Math.max(box.x + box.width / 2, 8), viewport.width - 2);
    const y = Math.min(Math.max(box.y + box.height / 2, 8), viewport.height - 2);
    await page.mouse.move(x, y);
    const covered = await page.evaluate(
      ({ id, x, y }) => {
        const el = document.querySelector(`[data-survol="${id}"]`);
        const top = document.elementFromPoint(x, y);
        return !!el && !!top && !el.contains(top) && !top.contains(el) ? (top.getAttribute("aria-label") ?? top.tagName) : null;
      },
      { id: c.id, x, y },
    );
    const after = await snapshot(page, c.id, before.outside);
    await page.mouse.move(2, 2);
    const diff = difference(before, after);
    if (process.env.SURVOL_DEBUG) trace.push(`${where} [${theme}] ${c.label} → ${diff ? diff.detail : "rien"}${covered ? ` (sous ${covered})` : ""}`);
    if (!diff) fail(c.label, covered ? `aucun changement (recouvert par ${covered})` : "aucun changement au survol");
    else if (!diff.visible) fail(c.label, `changement trop faible (${diff.detail})`);
  }
  return failures;
}

/** `SURVOL_DEBUG=1` : chaque élément survolé et ce qui a changé (test-results/survol-trace-*.txt). */
const trace: string[] = [];

/** Garde le détail (test-results/survol-*.json) et vérifie qu'il n'y a aucun défaut. */
function report(info: TestInfo, failures: Failure[]) {
  mkdirSync("test-results", { recursive: true });
  const file = info.title.replace(/[^\w-]+/g, "_");
  writeFileSync(`test-results/survol-${file}.json`, JSON.stringify(failures, null, 2));
  if (process.env.SURVOL_DEBUG) writeFileSync(`test-results/survol-trace-${file}.txt`, trace.splice(0).join("\n"));
  expect(failures.map((f) => `${f.page} [${f.theme}] ${f.element} : ${f.problem}`)).toEqual([]);
}

async function useTheme(page: Page, theme: Theme) {
  const res = await page.request.put("/api/settings", { data: { theme } });
  expect(res.ok()).toBe(true);
}

const mouseOnly = ({ hasTouch }: { hasTouch: boolean }) => hasTouch;

for (const theme of THEMES) {
  anonymousTest.describe(`survol hors connexion — ${theme}`, () => {
    anonymousTest.skip(({ browserName, isMobile }) => isMobile || browserName !== "chromium", "souris : ordinateur");
    anonymousTest.skip(mouseOnly, "écran tactile : pas de survol");

    anonymousTest(`connexion, inscription (${theme})`, async ({ page }, info) => {
      await page.addInitScript((t) => localStorage.setItem("cyberlab-theme", t), theme);
      const failures: Failure[] = [];
      await page.goto("/connexion");
      await expect(page.getByRole("button", { name: "Se connecter" })).toBeEnabled();
      failures.push(...(await audit(page, "connexion", theme)));
      await page.goto("/inscription");
      await expect(page.getByRole("button", { name: "Créer mon compte" })).toBeEnabled();
      failures.push(...(await audit(page, "inscription", theme)));
      report(info, failures);
    });
  });

  test.describe(`survol connecté — ${theme}`, () => {
    test.skip(({ isMobile, browserName }) => isMobile || browserName !== "chromium", "souris : ordinateur");
    test.skip(mouseOnly, "écran tactile : pas de survol");
    test.beforeEach(async ({ page }) => useTheme(page, theme));

    test(`accueil (nouveau joueur, puis en cours), page introuvable, paramètres, barre réduite (${theme})`, async ({ page }, info) => {
      const failures: Failure[] = [];
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Tes parcours" })).toBeVisible();
      failures.push(...(await audit(page, "accueil (nouveau joueur)", theme)));
      await saveRun(page, "initiation", INITIATION_SOLUTION.slice(0, 2));
      await saveRun(page, "linux-journaux", ["cat ticket.txt"]);
      await page.reload();
      await expect(page.getByRole("heading", { name: "Reprendre" })).toBeVisible();
      failures.push(...(await audit(page, "accueil (missions en cours)", theme)));
      await page.goto("/cette-page-n-existe-pas");
      await expect(page.getByRole("heading", { name: "Page introuvable" })).toBeVisible();
      failures.push(...(await audit(page, "page introuvable", theme)));
      await page.goto("/parametres");
      await expect(page.getByRole("radiogroup", { name: "Thème" })).toBeVisible();
      failures.push(...(await audit(page, "paramètres", theme)));
      await sidebar(page).getByRole("button", { name: "Réduire la barre latérale" }).click();
      await expect(sidebar(page)).toHaveAttribute("data-reduite", "");
      failures.push(...(await audit(page, "barre latérale réduite", theme, { only: "#barre-laterale" })));
      await sidebar(page).getByRole("button", { name: "Déplier la barre latérale" }).click();
      report(info, failures);
    });

    test(`missions : catalogue, recherche et filtres (${theme})`, async ({ page }, info) => {
      const failures: Failure[] = [];
      await openMissions(page);
      failures.push(...(await audit(page, "missions", theme)));
      // Chaque menu de filtre ouvert : ses cases (libellés entiers cliquables).
      const filters = page.getByRole("group", { name: "Filtres" });
      for (const name of ["Thématique", "Niveau", "Format", "Outil", "Notion", "Statut"]) {
        await filters.getByRole("button", { name, exact: true }).click();
        const menu = filters.getByRole("group", { name, exact: true });
        await expect(menu).toBeVisible();
        failures.push(...(await audit(page, `missions (filtre ${name} ouvert)`, theme, { only: `[role=group][aria-label="${name}"]` })));
        await page.keyboard.press("Escape");
        await expect(menu).toBeHidden();
      }
      await page.getByRole("searchbox").first().fill("linux");
      await expect(page).toHaveURL(/q=linux/);
      const checkbox = page.getByRole("checkbox", { name: /Débutant/ }).locator("visible=true").first();
      if (await checkbox.isVisible()) await checkbox.check();
      failures.push(...(await audit(page, "missions (recherche + filtre)", theme)));
      await page.getByRole("searchbox").first().fill("zzzzzz");
      await expect(page.getByText(/Aucune mission/).first()).toBeVisible();
      failures.push(...(await audit(page, "missions (aucun résultat)", theme)));
      report(info, failures);
    });

    test(`mission : briefing, terminal, code, objectifs (${theme})`, async ({ page }, info) => {
      const failures: Failure[] = [];
      await page.goto("/missions/initiation");
      await missionReady(page, "initiation");
      failures.push(...(await audit(page, "mission (début)", theme)));
      await run(page, "cat mission.txt");
      await run(page, "nmap 10.10.0.10");
      failures.push(...(await audit(page, "mission (terminal utilisé)", theme)));
      // Suggestions de complétion (Tab sur un début ambigu) : des puces cliquables.
      const command = page.getByLabel("Commande", { exact: true }).locator("visible=true");
      await command.fill("c");
      await command.press("Tab");
      await expect(page.getByRole("group", { name: "Suggestions" })).toBeVisible();
      failures.push(...(await audit(page, "mission (suggestions du terminal)", theme, { only: '[role=group][aria-label="Suggestions"]' })));
      await command.fill("");
      await page.getByRole("button", { name: "Demander un indice" }).click();
      await expect(page.getByLabel("Dernier indice")).toBeVisible();
      failures.push(...(await audit(page, "mission (indice affiché)", theme, { only: '[aria-label="Indice"]' })));
      const code = page.getByRole("button", { name: "Code", exact: true });
      if (await code.isVisible()) {
        await code.click();
        await expect(page.getByRole("button", { name: "Terminal", exact: true })).toBeVisible();
        failures.push(...(await audit(page, "mission (onglet Code)", theme)));
      }
      const restart = page.getByRole("button", { name: "Recommencer" });
      if (await restart.isVisible()) {
        await restart.click();
        failures.push(...(await audit(page, "mission (confirmation Recommencer)", theme)));
      }
      report(info, failures);
    });

    test(`mission réussie : débrief et correction (${theme})`, async ({ page }, info) => {
      const failures: Failure[] = [];
      await saveRun(page, "initiation", INITIATION_SOLUTION);
      await page.goto("/missions/initiation");
      await missionReady(page, "initiation");
      const debrief = page.getByRole("region", { name: "Mission accomplie" });
      await expect(debrief).toBeVisible();
      failures.push(...(await audit(page, "mission (débrief)", theme)));
      await debrief.getByRole("button", { name: /^Corriger la faille/ }).click();
      const panel = page.getByRole("region", { name: "Corriger la faille" });
      await expect(panel).toBeVisible();
      failures.push(...(await audit(page, "mission (correction)", theme)));
      await panel.getByRole("button", { name: "Vérifier ma correction" }).click();
      await expect(panel.getByRole("alert")).toContainText("Correction refusée", { timeout: 30_000 });
      failures.push(...(await audit(page, "mission (correction refusée)", theme)));
      await panel.getByRole("button", { name: "Voir le correctif de référence" }).click();
      await expect(panel.getByRole("group", { name: "Confirmer" })).toBeVisible();
      failures.push(...(await audit(page, "mission (confirmation du correctif de référence)", theme, { only: "[role=group][aria-label=Confirmer]" })));
      report(info, failures);
    });

    test(`atelier : fichiers, éditeur, autocomplétion, sortie (${theme})`, async ({ page }, info) => {
      const failures: Failure[] = [];
      await page.goto("/atelier");
      await expect(page.locator("[data-hydrated=true]")).toBeVisible();
      const editor = page.getByRole("textbox", { name: "Code de exemples/bonjour.py" });
      await expect(editor).toContainText("Bonjour depuis CyberLab");
      failures.push(...(await audit(page, "atelier", theme)));
      const files = page.getByRole("navigation", { name: "Fichiers" });
      await page.getByRole("button", { name: "Nouveau fichier" }).click();
      await expect(page.getByRole("button", { name: "Créer" })).toBeVisible();
      failures.push(...(await audit(page, "atelier (nouveau fichier)", theme, { only: '[aria-label="Fichiers"]' })));
      await page.getByRole("button", { name: "Annuler" }).click();
      await files.getByRole("button", { name: "Renommer exemples/bonjour.py" }).click();
      failures.push(...(await audit(page, "atelier (renommer)", theme, { only: '[aria-label="Fichiers"]' })));
      await files.getByRole("button", { name: "Annuler" }).click();
      await files.getByRole("button", { name: "Supprimer exemples/bonjour.py" }).click();
      await expect(files.getByRole("group", { name: "Confirmer la suppression" })).toBeVisible();
      failures.push(...(await audit(page, "atelier (confirmer la suppression)", theme, { only: '[aria-label="Fichiers"]' })));
      await files.getByRole("group", { name: "Confirmer la suppression" }).getByRole("button", { name: "Annuler" }).click();
      // Liste d'autocomplétion de CodeMirror ouverte : l'option choisie et les autres.
      await editor.click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("p");
      const list = page.getByRole("listbox");
      if (!(await list.isVisible())) await page.keyboard.press("Control+Space");
      await expect(list.getByRole("option").nth(1)).toBeVisible();
      failures.push(...(await audit(page, "atelier (autocomplétion)", theme, { only: ".cm-tooltip-autocomplete" })));
      await page.keyboard.press("Escape");
      report(info, failures);
    });

    test.describe("fenêtre étroite (souris)", () => {
      test.use({ viewport: { width: 700, height: 900 } });

      test(`tiroir, filtres, onglets de mission et d'atelier (${theme})`, async ({ page }, info) => {
        const failures: Failure[] = [];
        await openMissions(page);
        failures.push(...(await audit(page, "missions (étroit)", theme)));
        await page.getByRole("button", { name: /^Filtres/ }).click();
        const sheet = page.getByRole("dialog", { name: "Filtres" });
        await expect(sheet).toBeVisible();
        failures.push(...(await audit(page, "missions (panneau de filtres)", theme, { only: '[role=dialog][aria-modal="true"]' })));
        await sheet.getByRole("button", { name: "Fermer les filtres" }).click();
        await page.getByRole("button", { name: "Menu" }).locator("visible=true").click();
        const drawer = page.getByRole("dialog", { name: "Menu" });
        await expect(drawer).toBeVisible();
        failures.push(...(await audit(page, "tiroir de navigation", theme, { only: '[role=dialog][aria-label="Menu"]' })));
        await drawer.getByRole("button", { name: "Fermer le menu" }).click();
        await page.goto("/missions/initiation");
        await missionReady(page, "initiation");
        failures.push(...(await audit(page, "mission (étroit, onglets)", theme)));
        await page.goto("/atelier");
        await expect(page.locator("[data-hydrated=true]")).toBeVisible();
        failures.push(...(await audit(page, "atelier (étroit, onglets)", theme)));
        report(info, failures);
      });
    });
  });
}
