import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/** Premier chargement de Pyodide (≈ 14 Mo depuis le serveur de dev, contexte de navigateur neuf). */
const PYTHON_LOAD_TIMEOUT = 60_000;

async function runCode(page: Page, lang: "Python" | "JavaScript", code: string) {
  await page.getByLabel("Langage").selectOption({ label: lang });
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Exécuter" }).click();
}

/** Ouvre le banc d'essai et attend l'hydratation (sinon une saisie précoce peut être perdue). */
async function openHarness(page: Page) {
  await page.goto("/dev/runtime");
  await expect(page.getByTestId("isolation")).toHaveText("crossOriginIsolated : true");
}

const output = (page: Page) => page.getByTestId("output");

/** Exécute et attend la fin de cette exécution ; renvoie la sortie complète. */
async function runToEnd(page: Page, lang: "Python" | "JavaScript", code: string, exitCode: number) {
  const before = Number(await status(page).getAttribute("data-finished"));
  await runCode(page, lang, code);
  await expect(status(page)).toHaveAttribute("data-finished", String(before + 1), { timeout: PYTHON_LOAD_TIMEOUT });
  await expect(status(page)).toContainText(`Code de sortie : ${exitCode}`);
  return (await output(page).textContent()) ?? "";
}
// Statut du banc d'essai seulement : l'indicateur de Next en dev (« Compiling… ») est aussi un `status`.
const status = (page: Page) => page.getByRole("status").and(page.locator("[data-finished]"));

test.describe("exécuteur de code (/dev/runtime)", () => {
  test("Python : calcul, boucle infinie arrêtée, input() et arrêt pendant une saisie", async ({ page }) => {
    test.setTimeout(120_000);
    await openHarness(page);

    // Chargement à la demande, puis exécution.
    await runCode(page, "Python", "print(sum(range(10)))");
    await expect(status(page)).toContainText("Chargement de Python…");
    await expect(status(page)).toContainText("Code de sortie : 0", { timeout: PYTHON_LOAD_TIMEOUT });
    await expect(output(page)).toHaveText("45");

    // Boucle infinie : l'interface reste réactive, « Arrêter » rend la main en moins de 2 s.
    await runCode(page, "Python", "while True: pass");
    await expect(status(page)).toContainText("Exécution en cours…");
    await page.waitForTimeout(500);
    const start = Date.now();
    await page.getByLabel("Code").press("End"); // le thread principal répond
    expect(Date.now() - start).toBeLessThan(1_000);
    await page.getByRole("button", { name: "Arrêter" }).click();
    await expect(status(page)).toContainText("Code de sortie : 130", { timeout: 2_000 });
    await expect(output(page)).toContainText("KeyboardInterrupt");

    // L'exécution suivante fonctionne.
    await runCode(page, "Python", "print(1)");
    await expect(status(page)).toContainText("Code de sortie : 0");
    await expect(output(page)).toHaveText("1");

    // input() : demande bloquante, saisie reprise dans la sortie.
    await runCode(page, "Python", 'name = input("Nom ? ")\nprint("Salut", name)');
    const field = page.getByLabel("Saisie demandée : Nom ?");
    await field.fill("Kevin");
    await field.press("Enter");
    await expect(status(page)).toContainText("Code de sortie : 0");
    await expect(output(page)).toContainText("Nom ? Kevin");
    await expect(output(page)).toContainText("Salut Kevin");

    // « Arrêter » pendant l'attente d'une saisie.
    await runCode(page, "Python", 'input("Encore ? ")');
    await expect(page.getByLabel("Saisie demandée : Encore ?")).toBeVisible();
    await page.getByRole("button", { name: "Arrêter" }).click();
    await expect(status(page)).toContainText("Code de sortie : 130", { timeout: 2_000 });
    await expect(output(page)).toContainText("KeyboardInterrupt");
    await expect(page.getByLabel("Saisie demandée : Encore ?")).toHaveCount(0);
  });

  test("JavaScript : console.log, puis boucle infinie arrêtée", async ({ page }) => {
    await openHarness(page);
    await runCode(page, "JavaScript", "console.log(2+2)");
    await expect(status(page)).toContainText("Code de sortie : 0");
    await expect(output(page)).toHaveText("4");

    await runCode(page, "JavaScript", "while (true) {}");
    await expect(status(page)).toContainText("Exécution en cours…");
    await page.getByRole("button", { name: "Arrêter" }).click();
    await expect(status(page)).toContainText("Code de sortie : 130", { timeout: 2_000 });

    await runCode(page, "JavaScript", "console.log('encore')");
    await expect(output(page)).toHaveText("encore");
  });
});

test.describe("bac à sable des workers", () => {
  test("JavaScript : pas de réseau réel, pas de messagerie, pas d'import vers un autre site", async ({ page }) => {
    await openHarness(page);
    const apis = await runToEnd(
      page,
      "JavaScript",
      [
        "const chain = [];",
        "for (let o = self; o; o = Object.getPrototypeOf(o)) chain.push(o);",
        "const names = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'Worker', 'BroadcastChannel', 'indexedDB', 'caches', 'postMessage', 'close'];",
        "console.log(names.filter((n) => chain.some((o) => o[n] !== undefined)).join(',') || 'aucune');",
        // fetch global = le fetch simulé (le même que celui du script), jamais le natif des prototypes.
        "const simulated = self.fetch === fetch && chain.slice(1).every((o) => o.fetch === undefined);",
        "console.log('fetch global : ' + (simulated ? 'simulé' : 'natif'));",
      ].join("\n"),
      0,
    );
    expect(apis.trim()).toBe("aucune\nfetch global : simulé");

    const csp = await runToEnd(
      page,
      "JavaScript",
      [
        "let violation = 'aucune';",
        "self.addEventListener('securitypolicyviolation', (e) => { violation = e.effectiveDirective; });",
        "try { await import('https://sonde-reseau.example/x.js'); console.log('import réussi'); }",
        "catch { console.log('import refusé'); }",
        "await new Promise((r) => setTimeout(r, 200));",
        "console.log('violation : ' + violation);",
      ].join("\n"),
      0,
    );
    // La violation CSP prouve que l'import est bloqué par la politique (et non par un échec réseau).
    expect(csp).toContain("import refusé");
    expect(csp).toMatch(/violation : script-src/);
  });

  test("JavaScript : pas d'import de la session (même origine, hors /_next/static/ et /pyodide/)", async ({ page }) => {
    await openHarness(page);
    const out = await runToEnd(
      page,
      "JavaScript",
      [
        "let violation = 'aucune';",
        "self.addEventListener('securitypolicyviolation', (e) => { violation = e.effectiveDirective; });",
        "try { await import('/api/auth/get-session'); console.log('import réussi'); }",
        "catch { console.log('import refusé'); }",
        "await new Promise((r) => setTimeout(r, 200));",
        "console.log('violation : ' + violation);",
      ].join("\n"),
      0,
    );
    // Sans la restriction de chemin, l'import partirait (cookie de session compris) et n'échouerait
    // qu'au type MIME de la réponse, sans violation : la violation prouve que la requête est bloquée.
    expect(out).toContain("import refusé");
    expect(out).toMatch(/violation : script-src/);
  });

  test("JavaScript : pas d'import JSON de la session (module JSON soumis à la CSP)", async ({ page, browserName }) => {
    await openHarness(page);
    const out = await runToEnd(
      page,
      "JavaScript",
      [
        "let violation = 'aucune';",
        "self.addEventListener('securitypolicyviolation', (e) => { violation = e.effectiveDirective; });",
        "try { await import('/api/auth/get-session', { with: { type: 'json' } }); console.log('import réussi'); }",
        "catch { console.log('import refusé'); }",
        "await new Promise((r) => setTimeout(r, 200));",
        "console.log('violation : ' + violation);",
      ].join("\n"),
      0,
    );
    // Un module JSON n'est pas un script : Chromium soumet sa requête à connect-src ; WebKit, depuis un
    // worker, à worker-src. Vérifié en relâchant chaque directive : connect-src 'self' → l'import réussit
    // sous Chromium (réponse de get-session lisible, cookie compris) ; worker-src 'self' → il réussit
    // sous WebKit. Les deux restrictions (chemin de connect-src, worker-src 'none') sont donc nécessaires.
    expect(out).toContain("import refusé");
    expect(out).toMatch(browserName === "webkit" ? /violation : worker-src/ : /violation : connect-src/);
  });

  test("Python : ni js.fetch, ni XMLHttpRequest, ni pyodide.http, ni loadPackage", async ({ page }) => {
    test.setTimeout(120_000);
    const probes: string[] = [];
    page.on("request", (r) => r.url().includes("sonde-reseau") && probes.push(r.url()));
    await openHarness(page);
    const out = await runToEnd(
      page,
      "Python",
      [
        "import js, pyodide.http, pyodide_js",
        "attempts = [",
        "    ('js.fetch', lambda: js.fetch('/sonde-reseau')),",
        "    ('XMLHttpRequest', lambda: js.XMLHttpRequest.new()),",
        "    ('open_url', lambda: pyodide.http.open_url('/sonde-reseau')),",
        "    ('postMessage', lambda: js.postMessage('x')),",
        "    ('importScripts', lambda: js.importScripts('/sonde-reseau.js')),",
        "]",
        "for name, attempt in attempts:",
        "    try:",
        "        attempt()",
        "        print(name, 'ouvert')",
        "    except Exception:",
        "        print(name, 'bloqué')",
        "pyodide_js.loadPackage('/sonde-reseau.whl')",
      ].join("\n"),
      0,
    );
    expect(out).not.toContain("ouvert");
    for (const name of ["js.fetch", "XMLHttpRequest", "open_url", "postMessage", "importScripts"]) {
      expect(out).toContain(`${name} bloqué`);
    }
    await page.waitForTimeout(500);
    expect(probes).toEqual([]);
  });
});

test.describe("réseau simulé en mission (JavaScript)", () => {
  test("une requête non attendue termine avant la fin du script ; l'exemple affiche son statut", async ({ page }) => {
    await openHarness(page);
    await page.getByLabel("Réseau de la mission (initiation)").check();

    // Chaîne de promesses sans await : comme Node, le script attend la réponse.
    const chain = await runToEnd(page, "JavaScript", "fetch('http://10.10.0.10/').then((r) => console.log('statut', r.status))", 0);
    expect(chain).toBe("statut 200\n");

    // Forme de l'exemple de la bibliothèque (await de premier niveau).
    const example = [
      'const reponse = await fetch("http://10.10.0.10/");',
      'console.log("Statut :", reponse.status);',
      "const page = await reponse.text();",
      'console.log(page.split("\\n").slice(0, 5).join("\\n"));',
    ].join("\n");
    const out = await runToEnd(page, "JavaScript", example, 0);
    expect(out).toContain("Statut : 200");
    expect(out.split("\n").length).toBeGreaterThan(2);

    // Hors mission : erreur claire, pas de blocage.
    await page.getByLabel("Réseau de la mission (initiation)").uncheck();
    const offline = await runToEnd(page, "JavaScript", "fetch('http://10.10.0.10/').then((r) => console.log(r.status), (e) => console.log('échec'))", 0);
    expect(offline).toBe("échec\n");
  });
});

test.describe("isolation entre exécutions", () => {
  test("JavaScript : minuteurs attendus ou signalés, rien ne fuit dans l'exécution suivante", async ({ page }) => {
    await openHarness(page);
    expect(await runToEnd(page, "JavaScript", "setTimeout(() => console.log('fin'), 300)", 0)).toBe("fin\n");

    const ticking = await runToEnd(page, "JavaScript", "let n = 0;\nsetInterval(() => console.log('tic ' + ++n), 1000)", 0);
    expect(ticking).toContain("tic 2");
    expect(ticking).toContain("Avertissement : 1 minuteur(s) encore actif(s) après 3 s, arrêté(s).");

    expect(await runToEnd(page, "JavaScript", "self.onmessage = () => {}; globalThis.x = 1; console.log('suivant')", 0)).toBe(
      "suivant\n",
    );
    expect(await runToEnd(page, "JavaScript", "console.log(typeof x)", 0)).toBe("undefined\n");
    await page.waitForTimeout(1_500);
    await expect(output(page)).toHaveText("undefined");

    expect(await runToEnd(page, "JavaScript", "setTimeout(() => { throw new Error('boum') }, 10)", 1)).toBe(
      "Error: boum\n",
    );
  });

  test("Python : builtins rétablis, tâches et minuteurs annulés, saisie tardive sans blocage", async ({ page }) => {
    test.setTimeout(120_000);
    await openHarness(page);
    await runToEnd(page, "Python", "import builtins\nbuiltins.print = None\nbuiltins.secret = 1", 0);
    expect(await runToEnd(page, "Python", "print('ok', 'secret' in dir(__builtins__))", 0)).toBe("ok False\n");

    const tasks = await runToEnd(
      page,
      "Python",
      [
        "import asyncio, js",
        "from pyodide.ffi import create_proxy",
        "async def tard():",
        "    await asyncio.sleep(0.3)",
        "    print('trop tard')",
        "asyncio.ensure_future(tard())",
        "js.setInterval(create_proxy(lambda: print('tic')), 100)",
        "print('fin')",
      ].join("\n"),
      0,
    );
    expect(tasks).toContain("fin");
    expect(tasks).toContain(
      "Avertissement : des tâches encore en attente (asyncio, minuteurs) ont été annulées à la fin du script.",
    );
    expect(await runToEnd(page, "Python", "print('suivant')", 0)).toBe("suivant\n");
    await page.waitForTimeout(1_000);
    await expect(output(page)).toHaveText("suivant");

    // input() appelé par un rappel après la fin : refusé (EOFError), le worker ne reste pas bloqué.
    await runToEnd(
      page,
      "Python",
      [
        "import js",
        "from pyodide.ffi import create_once_callable",
        "js.Promise.resolve().then(create_once_callable(lambda _: input('tard ? ')))",
        "print('fin')",
      ].join("\n"),
      0,
    );
    expect(await runToEnd(page, "Python", "print(1)", 0)).toBe("1\n");
    await expect(page.getByLabel("Saisie demandée : tard ?")).toHaveCount(0);
  });
});

test("crossOriginIsolated vaut true sur les pages de l'appli", async ({ page }) => {
  for (const path of ["/", "/missions/initiation", "/dev/runtime"]) {
    const res = await page.goto(path);
    expect(res?.headers()["cross-origin-opener-policy"]).toBe("same-origin");
    expect(res?.headers()["cross-origin-embedder-policy"]).toBe("require-corp");
    expect(await page.evaluate(() => crossOriginIsolated), path).toBe(true);
  }
  // Page publique (sans session).
  await page.context().clearCookies();
  await page.goto("/connexion");
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
});
