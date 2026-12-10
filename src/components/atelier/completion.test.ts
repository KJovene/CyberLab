import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { describe, expect, it } from "vitest";
import { completionSources } from "./completion";
import type { EditorLanguage } from "./codemirror";

/** Toutes les propositions des sources du langage, curseur en fin de `doc`. */
async function labels(lang: EditorLanguage, doc: string, explicit = false): Promise<string[]> {
  const ext = lang === "python" ? python() : lang === "js" ? javascript() : [];
  const state = EditorState.create({ doc, extensions: ext });
  const context = new CompletionContext(state, doc.length, explicit);
  const results = await Promise.all(completionSources(lang).map((source) => source(context)));
  return results
    .filter((r): r is CompletionResult => r !== null)
    .flatMap((r) => r.options.filter((o) => o.label.startsWith(state.sliceDoc(r.from, doc.length))).map((o) => o.label));
}

describe("completionSources", () => {
  it("Python : mots-clés et fonctions natives", async () => {
    expect(await labels("python", "pri")).toContain("print");
    const all = await labels("python", "", true);
    for (const word of ["def", "return", "while", "import", "print", "len", "range", "input", "int", "str", "list", "dict", "open", "enumerate"]) {
      expect(all).toContain(word);
    }
  });

  it("Python : les noms déjà présents dans le fichier", async () => {
    expect(await labels("python", "compteur_de_ports = 3\ncomp")).toContain("compteur_de_ports");
  });

  it("Python : méthodes courantes après un point", async () => {
    const after = await labels("python", "ligne.spl");
    expect(after).toContain("split");
    expect(after).not.toContain("print");
  });

  it("JavaScript : mots-clés et objets globaux", async () => {
    const all = await labels("js", "", true);
    for (const word of ["let", "const", "function", "return", "console.log", "Math", "JSON", "fetch"]) expect(all).toContain(word);
    expect(await labels("js", "con")).toEqual(expect.arrayContaining(["console", "console.log", "const"]));
  });

  it("JavaScript : membres de console, Math, JSON et méthodes de tableaux", async () => {
    expect(await labels("js", "console.")).toEqual(expect.arrayContaining(["log", "error"]));
    expect(await labels("js", "Math.fl")).toEqual(["floor"]);
    expect(await labels("js", "JSON.")).toEqual(expect.arrayContaining(["parse", "stringify"]));
    expect(await labels("js", "ports.")).toEqual(expect.arrayContaining(["push", "map", "filter", "forEach", "includes", "join", "length"]));
  });

  it("JavaScript : les noms déjà présents dans le fichier", async () => {
    expect(await labels("js", "const adresseCible = 1;\nadr")).toContain("adresseCible");
  });

  it("rien dans une chaîne ni dans un commentaire", async () => {
    expect(await labels("python", 'print("pri')).not.toContain("print");
    expect(await labels("python", "# pri")).not.toContain("print");
    expect(await labels("js", "// con")).not.toContain("console");
    expect(await labels("js", "'con")).not.toContain("console");
  });

  it("mot déjà complet (mot-clé, fonction, nom du fichier) : pas de liste, Entrée va à la ligne", async () => {
    expect(await labels("python", "    pass")).toEqual([]);
    expect(await labels("python", "x = None")).toEqual([]);
    expect(await labels("python", "int")).toEqual([]);
    expect(await labels("python", "ports = 1\nports")).toEqual([]);
    expect(await labels("js", "break")).toEqual([]);
    expect(await labels("python", "pas")).toContain("pass");
  });

  it("aucune source pour le HTML, la configuration et le texte", () => {
    for (const lang of ["html", "ini", "text"] as const) expect(completionSources(lang)).toEqual([]);
  });
});
