import type { Page } from "@playwright/test";
import { expect, hideNextDevOverlay, test } from "./fixtures";

/** Premier chargement de Pyodide (≈ 14 Mo depuis le serveur de dev, contexte de navigateur neuf). */
const PYTHON_LOAD_TIMEOUT = 60_000;

const BUBBLE_SORT = `def tri_bulles(liste):
    n = len(liste)
    for i in range(n):
        for j in range(n - 1 - i):
            if liste[j] > liste[j + 1]:
                liste[j], liste[j + 1] = liste[j + 1], liste[j]
    return liste

print(tri_bulles([3, 1, 2]))
`;

/** Ouvre l'Atelier depuis l'accueil et attend l'hydratation. */
async function openAtelier(page: Page) {
  await page.goto("/");
  await page.getByRole("link", { name: "Atelier" }).click();
  await expect(page).toHaveURL(/\/atelier$/);
  await expect(page.locator("[data-hydrated=true]")).toBeVisible();
}

/** Mobile : affiche l'onglet demandé (sur ordinateur, tous les panneaux sont visibles). */
async function show(page: Page, tab: "Fichiers" | "Code" | "Sortie") {
  const t = page.getByRole("tab", { name: tab });
  if (await t.isVisible()) await t.click();
}

const editor = (page: Page, path: string) => page.getByRole("textbox", { name: `Code de ${path}` });
const output = (page: Page) => page.getByRole("log", { name: "Sortie" });
const runStatus = (page: Page) => page.getByRole("status", { name: "Exécution" });
const saveStatus = (page: Page) => page.getByRole("status", { name: "Enregistrement" });

async function setCode(page: Page, path: string, code: string) {
  await show(page, "Code");
  await editor(page, path).fill(code);
}

async function run(page: Page) {
  await page.getByRole("button", { name: "Exécuter" }).click();
  // Mobile : bascule automatique sur la sortie.
  const tab = page.getByRole("tab", { name: "Sortie" });
  if (await tab.isVisible()) await expect(tab).toHaveAttribute("aria-selected", "true");
}

test.describe("Atelier", () => {
  test("Python : créer, exécuter, retrouver après rechargement, input(), Arrêter, pas de réseau", async ({ page }, info) => {
    test.setTimeout(180_000);
    await openAtelier(page);

    // La bibliothèque neuve contient les exemples.
    await show(page, "Fichiers");
    await expect(page.getByRole("button", { name: "exemples/bonjour.py", exact: true })).toBeVisible();

    // Création : nom invalide refusé, puis algos/tri.py.
    await page.getByRole("button", { name: "Nouveau fichier" }).click();
    const name = page.getByLabel("Nom du nouveau fichier");
    await name.fill("../x.py");
    await name.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "Nom invalide" })).toBeVisible();
    await name.fill("algos/tri.py");
    await name.press("Enter");
    await expect(editor(page, "algos/tri.py")).toBeVisible();

    // Écran tactile : la barre de symboles insère au curseur et laisse le focus dans l'éditeur.
    if (info.project.name !== "desktop") {
      const code = editor(page, "algos/tri.py");
      await code.click();
      await page.getByRole("button", { name: "Indenter (4 espaces)" }).tap();
      await page.getByRole("button", { name: "Parenthèse ouvrante" }).tap();
      await expect.poll(() => code.evaluate((el) => el.textContent)).toBe("    (");
      await expect(code).toBeFocused();
    }

    // Tri à bulles exécuté (chargement de Python à la demande).
    await setCode(page, "algos/tri.py", BUBBLE_SORT);
    await run(page);
    await expect(output(page)).toContainText("[1, 2, 3]", { timeout: PYTHON_LOAD_TIMEOUT });
    await expect(runStatus(page)).toContainText("Terminé, code de sortie : 0");
    // Enregistré à l'exécution.
    await expect(saveStatus(page)).toHaveText("Enregistré");

    // Rechargement : le fichier (premier de la liste) est toujours là avec son contenu.
    await page.reload();
    await expect(page.locator("[data-hydrated=true]")).toBeVisible();
    await show(page, "Code");
    await expect(editor(page, "algos/tri.py")).toContainText("def tri_bulles(liste):");
    await expect(editor(page, "algos/tri.py")).toContainText("print(tri_bulles([3, 1, 2]))");

    // input() : saisie en ligne dans la sortie.
    await setCode(page, "algos/tri.py", 'nom = input("Nom ? ")\nprint("Salut", nom)\n');
    await run(page);
    const field = page.getByLabel("Saisie demandée : Nom ?");
    await field.fill("Kevin", { timeout: PYTHON_LOAD_TIMEOUT });
    await field.press("Enter");
    await expect(output(page)).toContainText("Nom ? Kevin");
    await expect(output(page)).toContainText("Salut Kevin");
    await expect(field).toHaveCount(0);

    // Boucle infinie : « Arrêter » rend la main.
    await setCode(page, "algos/tri.py", "while True:\n    pass\n");
    await run(page);
    await expect(runStatus(page)).toHaveText("Exécution en cours…");
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Arrêter" }).click();
    await expect(output(page)).toContainText("KeyboardInterrupt", { timeout: 3_000 });
    await expect(runStatus(page)).toHaveText("Arrêté.");

    // Pas de réseau simulé pour Python (P3-R7) : message français. Ctrl+Entrée sur ordinateur.
    await setCode(page, "algos/tri.py", "import requests\nrequests.get('http://10.10.0.10/')\n");
    if (info.project.name === "desktop") {
      await editor(page, "algos/tri.py").press("Control+Enter");
    } else {
      await run(page);
    }
    await expect(output(page)).toContainText("Le réseau simulé n'est accessible qu'en JavaScript (fetch)");
    await expect(runStatus(page)).toContainText("Terminé, code de sortie : 1");
  });

  test("fichiers : fetch sans réseau dans l'Atelier, renommer, supprimer, déluge de sortie", async ({ page }) => {
    await openAtelier(page);
    await show(page, "Fichiers");
    await page.getByRole("button", { name: "exemples/requete_http.js", exact: true }).click();
    await expect(editor(page, "exemples/requete_http.js")).toContainText("fetch(");

    await run(page);
    await expect(output(page)).toContainText("le réseau simulé n'existe que pendant une mission");
    await expect(runStatus(page)).toContainText("Terminé, code de sortie : 1");

    // Renommer.
    await show(page, "Fichiers");
    await page.getByRole("button", { name: "Renommer exemples/requete_http.js" }).click();
    const rename = page.getByLabel("Nouveau nom de exemples/requete_http.js");
    await rename.fill("exemples/http.js");
    await rename.press("Enter");
    await expect(page.getByRole("button", { name: "exemples/http.js", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "exemples/requete_http.js", exact: true })).toHaveCount(0);

    // Supprimer (confirmation en deux temps).
    await page.getByRole("button", { name: "Supprimer exemples/http.js" }).click();
    await page.getByRole("button", { name: "Oui, supprimer" }).click();
    await expect(page.getByRole("button", { name: "exemples/http.js", exact: true })).toHaveCount(0);

    // Rien ne revient au rechargement (les exemples ne sont jamais recréés).
    await page.reload();
    await expect(page.locator("[data-hydrated=true]")).toBeVisible();
    await show(page, "Fichiers");
    await expect(page.getByRole("button", { name: "exemples/bonjour.py", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "exemples/http.js", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "exemples/requete_http.js", exact: true })).toHaveCount(0);

    // Déluge de sortie : seules les dernières lignes sont affichées, la page reste utilisable.
    await page.getByRole("button", { name: "Nouveau fichier" }).click();
    const name = page.getByLabel("Nom du nouveau fichier");
    await name.fill("flot.js");
    await name.press("Enter");
    await setCode(page, "flot.js", "for (let i = 0; i < 50000; i++) console.log('ligne ' + i);\n");
    await run(page);
    await expect(output(page)).toContainText("ligne 49999", { timeout: 15_000 });
    await expect(output(page)).toContainText("lignes plus anciennes masquées");
    expect(await output(page).locator(":scope > div").count()).toBeLessThanOrEqual(2000);
  });
});

const BONJOUR = "exemples/bonjour.py";

test.describe("Atelier : même fichier ouvert ailleurs", () => {
  test("modifié dans une mission puis retour dans l'Atelier : la version de la mission est affichée, rien n'est perdu", async ({ page }) => {
    await openAtelier(page);
    await show(page, "Code");
    await expect(editor(page, BONJOUR)).toContainText("Bonjour depuis CyberLab");

    // Mission « Premier contact », onglet Code : le même fichier est modifié et enregistré.
    await page.getByRole("link", { name: "Accueil" }).click();
    await page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Premier contact" }) }).getByRole("link", { name: "Commencer" }).click();
    await expect(page).toHaveURL(/\/missions\/initiation$/);
    // L'Atelier reste monté (masqué) : seul l'écran affiché compte.
    await expect(page.locator("[data-hydrated=true]:visible")).toBeVisible();
    const codeTab = page.getByRole("tab", { name: "Code" });
    if (await codeTab.isVisible()) await codeTab.click();
    else await page.getByRole("button", { name: "Code", exact: true }).click();
    await expect(editor(page, BONJOUR)).toContainText("Bonjour depuis CyberLab");
    await editor(page, BONJOUR).fill('print("modifié dans la mission")\n');
    await expect(saveStatus(page)).toHaveText("Enregistré");

    // Retour à l'Atelier (gardé en mémoire) : le fichier, sans modification ici, est relu.
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(/\/atelier$/);
    await expect(page.locator("[data-hydrated=true]:visible")).toBeVisible();
    await show(page, "Code");
    await expect(editor(page, BONJOUR)).toContainText("modifié dans la mission");
    await editor(page, BONJOUR).fill('print("modifié dans la mission")\nprint("puis dans l\'Atelier")\n');
    await expect(saveStatus(page)).toHaveText("Enregistré");
    await expect(page.getByRole("alert").filter({ hasText: "ailleurs" })).toHaveCount(0);

    await page.reload();
    await expect(page.locator("[data-hydrated=true]")).toBeVisible();
    await show(page, "Code");
    await expect(editor(page, BONJOUR)).toContainText("modifié dans la mission");
    await expect(editor(page, BONJOUR)).toContainText("puis dans l'Atelier");
  });

  test("deux onglets : la modification périmée est signalée en conflit, puis « Écraser avec ma version »", async ({ page }) => {
    await openAtelier(page);
    await show(page, "Code");
    await expect(editor(page, BONJOUR)).toContainText("Bonjour depuis CyberLab");

    // Onglet A : enregistrement impossible (réseau coupé), la frappe reste dans l'éditeur.
    const blockPuts = "**/api/files/**";
    await page.route(blockPuts, (route) => (route.request().method() === "PUT" ? route.abort() : route.continue()));
    await editor(page, BONJOUR).fill('print("version A")\n');
    await expect(saveStatus(page)).toContainText("Serveur injoignable");

    // Onglet B : le même fichier est modifié et enregistré.
    const other = await page.context().newPage();
    await hideNextDevOverlay(other);
    await other.goto("/atelier");
    await expect(other.locator("[data-hydrated=true]")).toBeVisible();
    await show(other, "Code");
    await expect(editor(other, BONJOUR)).toContainText("Bonjour depuis CyberLab");
    await editor(other, BONJOUR).fill('print("version B")\n');
    await expect(saveStatus(other)).toHaveText("Enregistré");

    // Onglet A, réseau revenu : sa modification porte sur l'ancienne version → conflit, rien n'est écrasé.
    await page.unroute(blockPuts);
    await page.bringToFront();
    await editor(page, BONJOUR).fill('print("version A")\nprint("suite A")\n');
    const conflict = page.getByRole("alert").filter({ hasText: "modifié ailleurs" });
    await expect(conflict).toBeVisible();
    await expect(saveStatus(page)).toContainText("Ce fichier a été modifié ailleurs.");
    await expect(editor(page, BONJOUR)).toContainText("suite A");
    await other.reload();
    await expect(other.locator("[data-hydrated=true]")).toBeVisible();
    await show(other, "Code");
    await expect(editor(other, BONJOUR)).toContainText("version B");

    // Choix explicite : la version de l'onglet A remplace celle de B.
    await page.getByRole("button", { name: "Écraser avec ma version" }).click();
    await expect(saveStatus(page)).toHaveText("Enregistré");
    await expect(conflict).toHaveCount(0);
    await other.reload();
    await expect(other.locator("[data-hydrated=true]")).toBeVisible();
    await show(other, "Code");
    await expect(editor(other, BONJOUR)).toContainText("suite A");
    await other.close();
  });
});
