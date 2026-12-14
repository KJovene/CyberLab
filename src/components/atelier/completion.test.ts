import { completionStatus, currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createEditor, type EditorHandle } from "./codemirror";
import { completionSources } from "./completion";

// jsdom ne mesure rien : CodeMirror a besoin de rectangles (vides) pour placer le curseur et la liste.
beforeAll(() => {
  const empty = { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {} } as DOMRect;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => empty;
});

let handle: EditorHandle | null = null;
afterEach(() => {
  handle?.destroy();
  handle = null;
  document.body.replaceChildren();
});

type Lang = "python" | "js" | "bash";

/** Le vrai éditeur de l'Atelier (mêmes extensions que pour le joueur), curseur en fin de `doc`. */
function open(lang: Lang, doc: string): EditorView {
  handle?.destroy();
  const parent = document.body.appendChild(document.createElement("div"));
  handle = createEditor({ parent, doc, language: lang, label: "Code", onChange: () => {} });
  handle.view.dispatch({ selection: { anchor: doc.length } });
  handle.view.focus();
  return handle.view;
}

/** Une frappe au clavier (événement « input.type », comme une vraie frappe : déclenche l'autocomplétion). */
function typeChar(view: EditorView, ch: string) {
  const at = view.state.selection.main.head;
  view.dispatch({ changes: { from: at, insert: ch }, selection: { anchor: at + ch.length }, userEvent: "input.type" });
}

/** Attend la réponse des sources, puis le délai après lequel CodeMirror accepte Entrée/Tab dans une liste. */
async function settle(view: EditorView) {
  await new Promise((r) => setTimeout(r, 20));
  await vi.waitFor(() => expect(completionStatus(view.state)).not.toBe("pending"));
  await new Promise((r) => setTimeout(r, 100));
}

/**
 * La liste que le joueur voit réellement (sources fusionnées, filtrées et triées par CodeMirror) après
 * avoir tapé `doc` — le dernier mot lettre à lettre — ou après Ctrl+Espace (`explicit`).
 */
async function shown(lang: Lang, doc: string, explicit = false): Promise<string[]> {
  if (explicit) {
    const view = open(lang, doc);
    startCompletion(view);
    await settle(view);
    return currentCompletions(view.state).map((c) => c.label);
  }
  const word = /[\w$.]*$/.exec(doc)![0];
  const view = open(lang, doc.slice(0, doc.length - word.length));
  for (const ch of word) typeChar(view, ch);
  await settle(view);
  return completionStatus(view.state) === "active" ? currentCompletions(view.state).map((c) => c.label) : [];
}

/** Tape la dernière ligne lettre à lettre (avec des pauses dans le dernier mot), puis Entrée. */
async function typeThenEnter(lang: Lang, doc: string): Promise<string> {
  const lineStart = doc.lastIndexOf("\n") + 1;
  const word = /\w*$/.exec(doc)![0];
  const view = open(lang, doc.slice(0, lineStart));
  for (const ch of doc.slice(lineStart, doc.length - word.length)) typeChar(view, ch);
  for (const ch of word) {
    typeChar(view, ch);
    await new Promise((r) => setTimeout(r, 120));
  }
  await settle(view);
  runScopeHandlers(view, new KeyboardEvent("keydown", { key: "Enter" }), "editor");
  return view.state.doc.toString();
}

describe("autocomplétion : ce que le joueur voit", () => {
  it("Python : mots-clés et fonctions natives", async () => {
    expect(await shown("python", "pri")).toContain("print");
    const all = await shown("python", "", true);
    for (const word of ["def", "return", "while", "import", "print", "len", "range", "input", "int", "str", "list", "dict", "open", "enumerate"]) {
      expect(all).toContain(word);
    }
  });

  it("Python : les noms déjà présents dans le fichier", async () => {
    expect(await shown("python", "compteur_de_ports = 3\ncomp")).toContain("compteur_de_ports");
  });

  it("Python : méthodes courantes après un point (dès 2 lettres, ou Ctrl+Espace)", async () => {
    const after = await shown("python", "ligne = 'a b'\nligne.spl");
    expect(after).toContain("split");
    expect(after).not.toContain("print");
    expect(after).not.toContain("ligne");
    expect(await shown("python", "ligne.", true)).toEqual(expect.arrayContaining(["split", "strip", "append"]));
  });

  it("JavaScript : mots-clés et objets globaux", async () => {
    const all = await shown("js", "", true);
    for (const word of ["let", "const", "function", "return", "console.log", "Math", "JSON", "fetch"]) expect(all).toContain(word);
    expect(await shown("js", "con")).toEqual(expect.arrayContaining(["console", "console.log", "const"]));
  });

  it("JavaScript : membres de console, Math, JSON et méthodes de tableaux", async () => {
    expect(await shown("js", "console.lo")).toEqual(["log"]);
    expect(await shown("js", "console.", true)).toEqual(expect.arrayContaining(["log", "error"]));
    expect(await shown("js", "Math.fl")).toEqual(["floor"]);
    expect(await shown("js", "JSON.", true)).toEqual(expect.arrayContaining(["parse", "stringify"]));
    expect(await shown("js", "ports.", true)).toEqual(expect.arrayContaining(["push", "map", "filter", "forEach", "includes", "join", "length"]));
  });

  it("JavaScript : les noms déjà présents dans le fichier", async () => {
    expect(await shown("js", "const adresseCible = 1;\nadr")).toContain("adresseCible");
  });

  it("rien dans une chaîne ni dans un commentaire", async () => {
    expect(await shown("python", 'print("pri')).toEqual([]);
    expect(await shown("python", "# pri")).toEqual([]);
    expect(await shown("js", "// con")).toEqual([]);
    expect(await shown("js", "'con")).toEqual([]);
  });

  it("à la frappe, rien avant 2 lettres ; sous 3 lettres, seulement ce qui commence par le mot", async () => {
    expect(await shown("python", "x = s")).toEqual([]);
    expect(await shown("python", "host = ip")).toEqual([]); // pas de « zip »
    const de = await shown("python", "de");
    expect(de).toEqual(expect.arrayContaining(["def", "del"]));
    expect(de.every((label) => label.toLowerCase().startsWith("de"))).toBe(true);
  });

  it("mot déjà complet (mot-clé, fonction, nom du fichier) : pas de liste", async () => {
    expect(await shown("python", "    pass")).toEqual([]);
    expect(await shown("python", "x = None")).toEqual([]);
    expect(await shown("python", "int")).toEqual([]);
    expect(await shown("python", "ports = 1\nports")).toEqual([]);
    expect(await shown("python", "ip = '10.0.0.1'\nhost = ip")).toEqual([]);
    expect(await shown("python", "ip = 1\nhost = ip", true)).toEqual([]);
    expect(await shown("js", "break")).toEqual([]);
    expect(await shown("python", "pas")).toContain("pass");
  });

  it("ligne d'import : pas de mots-clés à la place du nom du module", async () => {
    expect(await shown("python", "import re")).toEqual([]);
    expect(await shown("python", "from os import pa")).toEqual([]);
  });

  it("aucune source pour le HTML, la configuration et le texte", () => {
    for (const lang of ["html", "ini", "text"] as const) expect(completionSources(lang)).toEqual([]);
  });
});

describe("Entrée en fin de ligne ne réécrit jamais un nom déjà tapé", () => {
  const cases: [Lang, string][] = [
    ["python", "for i in range(3):\n    t = t + i"],
    ["python", "total = 0\nfor i in range(10):\n    total = total + i"],
    ["python", "for ligne in f:\n    print(ligne)\n    n = n + 1\n    x = n"],
    ["python", 'ip = "10.0.0.1"\nhost = ip'],
    ["python", 's = "abc"\nx = s'],
    ["js", "for (let i = 0; i < 3; i++) {\n  s = s + i"],
    ["js", "const el = document.body;\nlet x = el"],
  ];

  it.each(cases)("%s : %j + Entrée → nouvelle ligne, code inchangé", async (lang, doc) => {
    const after = await typeThenEnter(lang, doc);
    expect(after.startsWith(`${doc}\n`)).toBe(true);
    expect(after.slice(doc.length + 1).trim()).toBe("");
  });

  it("Ctrl+Espace sur un nom déjà présent : pas de liste non plus", async () => {
    for (const [lang, doc] of cases) expect(await shown(lang, doc, true)).toEqual([]);
  });

  it("« pri » + Entrée donne toujours print", async () => {
    expect(await typeThenEnter("python", "pri")).toBe("print");
  });

  it("bash : mots-clés de for et commandes du terminal ; rien dans une chaîne, un commentaire ou après $", async () => {
    expect(await shown("bash", "pi")).toContain("ping");
    expect(await shown("bash", "for h in a; do echo $h; don")).toEqual(["done"]);
    expect(await shown("bash", "chm")).toEqual(["chmod"]);
    expect(await shown("bash", "echo 'pi")).toEqual([]);
    expect(await shown("bash", "# pi")).toEqual([]);
    expect(await shown("bash", "echo $HO")).toEqual([]);
    expect(await shown("bash", "ping")).toEqual([]);
    expect(await typeThenEnter("bash", "curl -s http://10.10.0.10/ | gre")).toBe("curl -s http://10.10.0.10/ | grep");
  });
});
