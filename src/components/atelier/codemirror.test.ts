import { completionStatus, currentCompletions } from "@codemirror/autocomplete";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { codeHighlight, createEditor, type EditorHandle, type EditorLanguage } from "./codemirror";
import { CODE_TOKEN_NAMES } from "@/components/ui/tokens";
import { setKeyboardBand } from "@/components/input/keyboard";

// jsdom ne mesure rien : CodeMirror a besoin de rectangles (vides) pour placer le curseur.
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

function open(language: EditorLanguage, doc = "") {
  const parent = document.body.appendChild(document.createElement("div"));
  handle = createEditor({ parent, doc, language, label: "Code", onChange: () => {} });
  handle.view.focus();
  return handle.view;
}

/** Frappe au clavier (événement « input.type », comme une vraie frappe : déclenche l'autocomplétion). */
function typeText(view: EditorView, text: string) {
  const at = view.state.selection.main.head;
  view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent: "input.type" });
}

/** Liste ouverte et utilisable (CodeMirror ignore Entrée/Tab dans les 75 ms qui suivent son ouverture). */
async function completionOpen(view: EditorView) {
  await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
  await new Promise((r) => setTimeout(r, 100));
}

const press = (view: EditorView, key: string) => runScopeHandlers(view, new KeyboardEvent("keydown", { key }), "editor");

describe("autocomplétion dans l'éditeur", () => {
  it("Python : « pri » propose print à la frappe ; Tab l'accepte", async () => {
    const view = open("python");
    typeText(view, "pri");
    await completionOpen(view);
    expect(currentCompletions(view.state).map((c) => c.label)).toContain("print");
    expect(press(view, "Tab")).toBe(true);
    expect(view.state.doc.toString()).toBe("print");
    expect(completionStatus(view.state)).toBeNull();
  });

  it("Entrée accepte aussi ; Échap ferme la liste sans rien insérer", async () => {
    const view = open("js");
    typeText(view, "cons");
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    expect(press(view, "Escape")).toBe(true);
    expect(completionStatus(view.state)).toBeNull();
    expect(view.state.doc.toString()).toBe("cons");

    typeText(view, "o");
    await completionOpen(view);
    expect(press(view, "Enter")).toBe(true);
    expect(view.state.doc.toString()).toMatch(/^consol/);
  });

  it("mot-clé tapé en entier (« pass ») : la liste se ferme, Entrée va à la ligne", async () => {
    const view = open("python");
    typeText(view, "pa");
    await completionOpen(view);
    typeText(view, "ss");
    await vi.waitFor(() => expect(completionStatus(view.state)).toBeNull());
    expect(press(view, "Enter")).toBe(true);
    expect(view.state.doc.toString()).toBe("pass\n");
  });

  it("sans liste ouverte, Tab indente (4 espaces)", () => {
    const view = open("python", "x = 1");
    view.dispatch({ selection: { anchor: 5 } });
    expect(press(view, "Tab")).toBe(true);
    expect(view.state.doc.toString()).toBe("    x = 1");
  });

  it("pas d'autocomplétion pour le HTML, la configuration ni le texte (Tab indente)", async () => {
    for (const lang of ["html", "ini", "text"] as const) {
      const view = open(lang);
      typeText(view, "pri");
      await new Promise((r) => setTimeout(r, 200));
      expect(completionStatus(view.state)).toBeNull();
      expect(press(view, "Tab")).toBe(true);
      expect(view.state.doc.toString()).toBe("    pri");
      handle?.destroy();
      handle = null;
    }
  });

  it("bash : coloration du mode shell (commentaire, chaîne, variable) et autocomplétion des commandes", async () => {
    const view = open("bash", '# test\necho "$HOME" $1\n');
    const classes = [...view.contentDOM.querySelectorAll("span")].map((s) => `${s.className}:${s.textContent}`);
    expect(classes.some((c) => c.endsWith(":# test"))).toBe(true);
    expect(classes.some((c) => c.includes('"'))).toBe(true);
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    typeText(view, "pin");
    await completionOpen(view);
    expect(currentCompletions(view.state).map((c) => c.label)).toContain("ping");
  });

  it("changer de langage active ou retire l'autocomplétion", async () => {
    const view = open("text");
    handle!.setLanguage("python");
    typeText(view, "pri");
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
  });
});

describe("coloration propre au thème", () => {
  const rules = () => codeHighlight.module!.getRules();
  /** Règle CSS de la classe posée sur le texte `text` dans l'éditeur. */
  const ruleFor = (view: EditorView, text: string) => {
    const span = [...view.contentDOM.querySelectorAll("span")].find((s) => s.textContent === text);
    expect(span, text).toBeDefined();
    const cls = span!.className.split(/\s+/).find((c) => rules().includes(`.${c} `) || rules().includes(`.${c}{`));
    expect(cls, `classe de « ${text} »`).toBeDefined();
    return rules()
      .split("\n")
      .find((r) => r.startsWith(`.${cls}`))!;
  };

  it("sélection et ligne active : teintes propres au thème (variables --selection, --ligne-active)", () => {
    open("python", "x = 1");
    const sheets = [
      ...[...document.querySelectorAll("style")].map((s) => s.textContent ?? ""),
      ...(document.adoptedStyleSheets ?? []).flatMap((s) => [...s.cssRules].map((r) => r.cssText)),
    ].join("\n");
    expect(sheets).toMatch(/cm-selectionBackground[^}]*var\(--selection\)/);
    expect(sheets).toMatch(/cm-activeLine[^}]*var\(--ligne-active\)/);
  });

  it("le style de coloration référence les six variables CSS de code", () => {
    for (const nom of CODE_TOKEN_NAMES) expect(rules()).toContain(`var(--color-${nom})`);
  });

  it("Python : mot-clé, fonction définie (gras), chaîne, nombre, commentaire (italique), classe", () => {
    const view = open("python", 'class Port:\n    pass\ndef scan(n):\n    return "ok", 22, True  # vu\n');
    expect(ruleFor(view, "def")).toContain("var(--color-code-mot)");
    expect(ruleFor(view, "scan")).toMatch(/var\(--color-code-fonction\).*bold/);
    expect(ruleFor(view, '"ok"')).toContain("var(--color-code-chaine)");
    expect(ruleFor(view, "22")).toContain("var(--color-code-nombre)");
    expect(ruleFor(view, "True")).toContain("var(--color-code-nombre)");
    expect(ruleFor(view, "# vu")).toMatch(/var\(--color-code-commentaire\).*italic/);
    expect(ruleFor(view, "Port")).toContain("var(--color-code-type)");
  });
});

describe("schéma clair ou sombre de l'éditeur", () => {
  afterEach(() => document.documentElement.removeAttribute("data-theme"));

  it("suit le thème actif : clair à l'ouverture, puis sombre quand le joueur change de thème", async () => {
    document.documentElement.setAttribute("data-theme", "clair");
    const view = open("python");
    expect(view.state.facet(EditorView.darkTheme)).toBe(false);
    document.documentElement.setAttribute("data-theme", "noir");
    await vi.waitFor(() => expect(view.state.facet(EditorView.darkTheme)).toBe(true));
    document.documentElement.setAttribute("data-theme", "clair-contraste");
    await vi.waitFor(() => expect(view.state.facet(EditorView.darkTheme)).toBe(false));
  });

  it("sans thème posé : le thème par défaut (sombre)", () => {
    expect(open("python").state.facet(EditorView.darkTheme)).toBe(true);
  });
});

describe("clavier virtuel : la barre de symboles ne cache pas la ligne du curseur", () => {
  const owner = {};
  afterEach(() => setKeyboardBand(owner, null));

  it("éditeur focalisé : marge basse couverte jusqu'au haut de la barre, et place pour faire remonter la fin", () => {
    const view = open("python", "a\nb\nc");
    vi.spyOn(view.scrollDOM, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 700, left: 0, right: 390 } as DOMRect);
    const scroll = vi.spyOn(view, "dispatch");
    setKeyboardBand(owner, { visibleTop: 0, barTop: 420 });
    const covered = view.state.facet(EditorView.coveredMargins).map((f) => f(view)).filter(Boolean);
    expect(covered).toContainEqual(expect.objectContaining({ bottom: 420, top: 0 }));
    expect(view.contentDOM.style.paddingBottom).toBe("288px"); // 700 − 420 + 8
    expect(scroll).toHaveBeenCalled();

    setKeyboardBand(owner, null);
    const after = view.state.facet(EditorView.coveredMargins).map((f) => f(view));
    expect(after.some((m) => m?.bottom != null)).toBe(false);
    expect(view.contentDOM.style.paddingBottom).toBe("");
  });

  it("éditeur sans focus : rien ne change", () => {
    const view = open("python", "a");
    view.contentDOM.blur();
    setKeyboardBand(owner, { visibleTop: 0, barTop: 420 });
    expect(view.contentDOM.style.paddingBottom).toBe("");
  });
});

describe("survol de la liste d'autocomplétion", () => {
  /** Règles CSS injectées par CodeMirror (feuilles adoptées ou balises `<style>` selon le navigateur). */
  const injectedCss = () =>
    [...document.adoptedStyleSheets, ...[...document.querySelectorAll("style")].map((s) => s.sheet).filter((s) => s !== null)]
      .flatMap((sheet) => [...sheet.cssRules].map((r) => r.cssText))
      .join("\n");

  it("chaque option se survole, l'option choisie aussi (jetons du thème seulement)", () => {
    open("python");
    const css = injectedCss();
    const rule = (selector: RegExp) => css.split("\n").find((r) => selector.test(r)) ?? "";
    expect(rule(/> li:hover\s*\{/)).toMatch(/background-color:.*var\(--color-trait\)/);
    const selected = rule(/> li\[aria-selected\]:hover\s*\{/);
    expect(selected).toMatch(/background-color:.*var\(--color-sodium\).*var\(--color-encre\)/);
  });
});
