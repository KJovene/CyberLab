/**
 * Garde « survol partout » : chaque élément cliquable écrit dans `src/components` et `src/app` porte une
 * classe `hover:` (état de survol visible, distinct du focus, qui est un contour global), et les couleurs
 * de survol ne sont que des jetons du design system (les thèmes redéfinissent ces jetons).
 *
 * Analyse statique du JSX avec le compilateur TypeScript (pas d'expressions régulières sur le source) :
 * - éléments visés : `<button>`, `<a>`, `<Link>`, `<summary>` et tout élément de rôle button/link/tab ;
 * - le `className` est lu tel qu'écrit ; s'il cite des constantes ou fonctions (du même fichier ou
 *   importées d'un module du projet), leur texte est ajouté avant la vérification ;
 * - `<Button>` (src/components/ui/Button.tsx) est couvert par ses variantes, vérifiées ici une à une.
 * Une classe calculée ailleurs (prop) ne peut pas être vérifiée : le test échoue plutôt que de l'ignorer.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { BUTTON_VARIANTS } from "./Button";

// Vitest est lancé depuis la racine du dépôt.
const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const SCANNED = [join(SRC, "components"), join(SRC, "app")];

/** Éléments dont la classe vient d'ailleurs, avec la raison (à garder aussi court que possible). */
const EXEMPT: Record<string, string> = {
  // Le bouton du kit applique `BUTTON_VARIANTS[variant]` : chaque variante est vérifiée ci-dessous.
  "src/components/ui/Button.tsx": "variantes vérifiées par « chaque variante de Button a un survol »",
};

/**
 * Fichiers d'un autre lot de l'interface v2 (agent C : édition mobile), non modifiés ici. À retirer à
 * l'intégration : la barre de symboles doit alors avoir son survol (voir le rapport de l'agent B).
 */
const PENDING_OTHER_AGENT = new Set(["src/components/atelier/SymbolBar.tsx"]);

const TOKENS = ["encre", "ardoise", "trait", "brume", "papier", "sodium", "signal", "alerte"];
const COLOR_UTILITY = /^(bg|text|border(-[trblxy])?|decoration|outline|ring|shadow|fill|stroke|from|via|to|accent|caret)-(.+)$/;
const NON_COLOR_TEXT = /^(xs|sm|base|lg|xl|\d?xl|left|right|center|justify|start|end|wrap|nowrap|balance|pretty|clip|ellipsis|\[.*\])$/;
const NON_COLOR_BORDER = /^(\d+|solid|dashed|dotted|double|none|hidden|x|y|t|r|b|l|s|e)$/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : [];
  });
}

const sources = new Map<string, ts.SourceFile>();
function parse(path: string): ts.SourceFile {
  let sf = sources.get(path);
  if (!sf) {
    sf = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    sources.set(path, sf);
  }
  return sf;
}

function resolveModule(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  for (const ext of [".ts", ".tsx", "/index.ts", "/index.tsx"]) if (existsSync(base + ext)) return base + ext;
  return null;
}

/** Texte de la déclaration (const, fonction) de `name` au premier niveau du fichier, ou de son import. */
function declarationText(sf: ts.SourceFile, name: string, seen: Set<string>): string {
  const key = `${sf.fileName}#${name}`;
  if (seen.has(key)) return "";
  seen.add(key);
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return expand(sf, d.initializer, seen);
      }
    } else if (ts.isFunctionDeclaration(st) && st.name?.text === name && st.body) {
      return expand(sf, st.body, seen);
    } else if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const named = st.importClause?.namedBindings;
      if (named && ts.isNamedImports(named) && named.elements.some((e) => e.name.text === name)) {
        const element = named.elements.find((e) => e.name.text === name)!;
        const target = resolveModule(sf.fileName, st.moduleSpecifier.text);
        if (target) return declarationText(parse(target), (element.propertyName ?? element.name).text, seen);
      }
    }
  }
  return "";
}

/** Texte d'une expression, augmenté du texte des identifiants qu'elle cite (constantes, fonctions). */
function expand(sf: ts.SourceFile, node: ts.Node, seen: Set<string>): string {
  let text = node.getText(sf);
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n)) text += ` ${declarationText(sf, n.text, seen)}`;
    ts.forEachChild(n, visit);
  };
  visit(node);
  return text;
}

type Clickable = { file: string; line: number; tag: string; classes: string };

function attr(el: ts.JsxOpeningLikeElement, name: string) {
  return el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
}

function clickables(path: string): Clickable[] {
  const sf = parse(path);
  const found: Clickable[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      const role = attr(node, "role")?.initializer;
      const roleText = role && ts.isStringLiteral(role) ? role.text : "";
      if (["button", "a", "Link", "summary"].includes(tag) || ["button", "link", "tab"].includes(roleText)) {
        const init = attr(node, "className")?.initializer;
        const classes = !init
          ? ""
          : ts.isStringLiteral(init)
            ? init.text
            : ts.isJsxExpression(init) && init.expression
              ? expand(sf, init.expression, new Set())
              : "";
        found.push({ file: relative(ROOT, path), line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, tag, classes });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Classes `hover:…` qui fixent une couleur autre qu'un jeton (hex, rgb, palette Tailwind…). */
function nonTokenHoverColors(classes: string): string[] {
  const hovers = classes.match(/(?:^|[\s"'`{])((?:[\w-]+:)*hover:[^\s"'`}]+)/g) ?? [];
  return hovers
    .map((h) => h.replace(/^[\s"'`{]/, ""))
    .filter((h) => {
      const utility = h.split(":").at(-1)!.replace(/^!/, "");
      const m = COLOR_UTILITY.exec(utility);
      if (!m) return false;
      const [, kind, , value] = m;
      if (kind === "text" && NON_COLOR_TEXT.test(value)) return false;
      if (kind.startsWith("border") && NON_COLOR_BORDER.test(value)) return false;
      if (kind === "shadow" && /^(sm|md|lg|xl|2xl|none|inner)$/.test(value)) return false;
      // Épaisseurs et styles (decoration-2, outline-dashed…) : pas des couleurs.
      if (/^(\d+(\.\d+)?|px|auto|from-font|none|solid|dashed|dotted|double|wavy|offset-\d+)$/.test(value)) return false;
      const color = value.replace(/\/\d+$/, "");
      return !TOKENS.includes(color) && !["transparent", "current", "inherit"].includes(color);
    });
}

const all = SCANNED.flatMap(walk).flatMap(clickables);

describe("survol : chaque élément cliquable", () => {
  it("l'analyse trouve bien les éléments cliquables (garde-fou du test lui-même)", () => {
    expect(all.length).toBeGreaterThan(10);
    const files = new Set(all.map((c) => c.file));
    for (const f of ["src/components/atelier/FileTree.tsx", "src/components/mission/MobileTabs.tsx", "src/components/terminal/KeyBar.tsx"]) {
      expect(files, f).toContain(f);
    }
  });

  it("porte une classe hover: (sauf exceptions documentées)", () => {
    const missing = all
      .filter((c) => !(c.file in EXEMPT) && !PENDING_OTHER_AGENT.has(c.file))
      .filter((c) => !/(^|[\s"'`{:])hover:/.test(c.classes))
      .map((c) => `${c.file}:${c.line} <${c.tag}>`);
    expect(missing).toEqual([]);
  });

  it("n'utilise au survol que les couleurs des jetons", () => {
    const bad = all.flatMap((c) => nonTokenHoverColors(c.classes).map((h) => `${c.file}:${c.line} ${h}`));
    expect(bad).toEqual([]);
  });

  it("le détecteur de couleurs hors jetons fonctionne", () => {
    expect(nonTokenHoverColors("hover:bg-trait/20 hover:text-papier hover:underline hover:border-sodium hover:decoration-2")).toEqual([]);
    expect(nonTokenHoverColors("hover:bg-[#123456] hover:text-white hover:bg-slate-700")).toHaveLength(3);
  });
});

describe("chaque variante de Button a un survol", () => {
  it.each(Object.entries(BUTTON_VARIANTS))("%s", (_variant, classes) => {
    expect(classes).toMatch(/(^|\s)hover:/);
    expect(nonTokenHoverColors(classes)).toEqual([]);
  });
});
