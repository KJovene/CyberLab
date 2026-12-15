/**
 * Garde « survol partout » : chaque élément cliquable écrit dans `src/components` et `src/app` porte une
 * classe `hover:` (état de survol visible, distinct du focus, qui est un contour global), et les couleurs
 * de survol ne sont que des jetons du design system (les thèmes redéfinissent ces jetons).
 *
 * Analyse statique du JSX avec le compilateur TypeScript (pas d'expressions régulières sur le source) :
 * - éléments visés : `<button>`, `<a>`, `<Link>`, `<summary>`, tout `<label>` qui contient une case à
 *   cocher ou un bouton radio
 *   et tout élément de rôle button/link/tab/radio/option/menuitem ;
 * - le `className` est lu tel qu'écrit ; s'il cite des constantes ou fonctions (du même fichier ou
 *   importées d'un module du projet), leur texte est ajouté avant la vérification ;
 * - une classe conditionnelle (`a ? b : c`, `a && b`, gabarit, tableau…) est développée en toutes ses
 *   variantes possibles : chacune doit porter `hover:` (dans sa branche ou dans la partie commune) ;
 * - `<Button>` (src/components/ui/Button.tsx) est couvert par ses variantes, vérifiées ici une à une ;
 * - un élément non interactif (`<div>`, `<li>`…) avec un `onClick` est une zone cliquable : `hover:` et
 *   `cursor-pointer`, sauf un voile `aria-hidden` (clic à côté d'un panneau) ou une zone de texte
 *   `cursor-text` (clic qui place le focus dans un champ, comme la sortie du terminal) ;
 * - curseurs : `cursor-pointer` sur une case à cocher ou un bouton radio visible, `cursor-not-allowed`
 *   sur un bouton qui peut être désactivé (`disabled`).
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

/** Déclaration `const name = …` n'importe où dans le fichier (constante locale d'un composant). */
function localInitializer(sf: ts.SourceFile, name: string): ts.Expression | undefined {
  let found: ts.Expression | undefined;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer) found = n.initializer;
    else ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

/** Déclaration de premier niveau (constante, fonction) de `name`, ou celle qu'il importe d'un module du projet. */
function topLevel(sf: ts.SourceFile, name: string): { sf: ts.SourceFile; node: ts.Node } | null {
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return { sf, node: d.initializer };
      }
    } else if (ts.isFunctionDeclaration(st) && st.name?.text === name && st.body) {
      return { sf, node: st };
    } else if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const named = st.importClause?.namedBindings;
      const element = named && ts.isNamedImports(named) ? named.elements.find((e) => e.name.text === name) : undefined;
      const target = element && resolveModule(sf.fileName, st.moduleSpecifier.text);
      if (element && target) return topLevel(parse(target), (element.propertyName ?? element.name).text);
    }
  }
  const local = localInitializer(sf, name);
  return local ? { sf, node: local } : null;
}

const MAX_VARIANTS = 256;
const product = (parts: string[][]): string[] =>
  parts
    .reduce<string[]>((acc, options) => acc.flatMap((a) => options.map((o) => `${a} ${o}`)), [""])
    .slice(0, MAX_VARIANTS);

/** Expressions renvoyées par une fonction (corps concis ou `return`). */
function returned(node: ts.Node): ts.Expression[] {
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) && node.body) {
    if (!ts.isBlock(node.body)) return [node.body];
    const out: ts.Expression[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
      else if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
    };
    ts.forEachChild(node.body, visit);
    return out;
  }
  return [];
}

/**
 * Toutes les chaînes de classes qu'une expression peut produire. Ce qui ne se résout pas (prop,
 * paramètre) compte pour une chaîne vide : il faut alors un `hover:` ailleurs dans la même variante.
 */
function variants(sf: ts.SourceFile, node: ts.Node, seen: Set<string>): string[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) {
    return variants(sf, node.expression, seen);
  }
  if (ts.isTemplateExpression(node)) {
    return product([[node.head.text], ...node.templateSpans.flatMap((span) => [variants(sf, span.expression, seen), [span.literal.text]])]);
  }
  if (ts.isConditionalExpression(node)) return [...variants(sf, node.whenTrue, seen), ...variants(sf, node.whenFalse, seen)];
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return [...variants(sf, node.right, seen), ""];
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      return [...variants(sf, node.left, seen), ...variants(sf, node.right, seen)];
    }
    if (op === ts.SyntaxKind.PlusToken) return product([variants(sf, node.left, seen), variants(sf, node.right, seen)]);
    return [""];
  }
  if (ts.isArrayLiteralExpression(node)) return product(node.elements.map((e) => variants(sf, e, seen)));
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.flatMap((p) => (ts.isPropertyAssignment(p) ? variants(sf, p.initializer, seen) : [""]));
  }
  if (ts.isCallExpression(node)) {
    // `[…].join(" ")` ou `classes(a, b)` : chaque morceau compte.
    if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "join") {
      return variants(sf, node.expression.expression, seen);
    }
    const fn = ts.isIdentifier(node.expression) ? resolveNode(sf, node.expression.text, seen) : null;
    const fromBody = fn ? returned(fn.node).flatMap((r) => variants(fn.sf, r, seen)) : [];
    const args = product(node.arguments.map((a) => variants(sf, a, seen)));
    return fromBody.length > 0 ? product([fromBody, args]) : args;
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const object = ts.isIdentifier(node.expression) ? resolveNode(sf, node.expression.text, seen) : null;
    if (object && ts.isObjectLiteralExpression(object.node)) {
      const key = ts.isPropertyAccessExpression(node)
        ? node.name.text
        : ts.isStringLiteral(node.argumentExpression)
          ? node.argumentExpression.text
          : null;
      const props = object.node.properties.filter(
        (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && (key === null || p.name.getText(object.sf).replace(/["']/g, "") === key),
      );
      if (props.length > 0) return props.flatMap((p) => variants(object.sf, p.initializer, seen));
    }
    return [""];
  }
  if (ts.isIdentifier(node)) {
    const target = resolveNode(sf, node.text, seen);
    return target ? variants(target.sf, target.node, seen) : [""];
  }
  return [node.getText(sf)];
}

function resolveNode(sf: ts.SourceFile, name: string, seen: Set<string>): { sf: ts.SourceFile; node: ts.Node } | null {
  const key = `${sf.fileName}#${name}`;
  if (seen.has(key)) return null;
  const found = topLevel(sf, name);
  if (found) seen.add(key);
  return found;
}

type Clickable = { file: string; line: number; tag: string; classes: string; variants: string[] };

function attr(el: ts.JsxOpeningLikeElement, name: string) {
  return el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
}

const CLICKABLE_ROLES = ["button", "link", "tab", "radio", "option", "menuitem"];

/** Une case à cocher ou un bouton radio quelque part dans l'élément (le libellé entier se clique). */
function containsInput(node: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node) => {
    if (found) return;
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === "input") {
      const type = attr(n, "type")?.initializer;
      found = !!type && ts.isStringLiteral(type) && ["checkbox", "radio"].includes(type.text);
    } else ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
  return found;
}

function clickables(path: string): Clickable[] {
  const sf = parse(path);
  const found: Clickable[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      const role = attr(node, "role")?.initializer;
      const roleText = role && ts.isStringLiteral(role) ? role.text : "";
      const wrapsInput = tag === "label" && ts.isJsxOpeningElement(node) && containsInput(node.parent);
      if (["button", "a", "Link", "summary"].includes(tag) || wrapsInput || CLICKABLE_ROLES.includes(roleText)) {
        const init = attr(node, "className")?.initializer;
        const classes = !init
          ? ""
          : ts.isStringLiteral(init)
            ? init.text
            : ts.isJsxExpression(init) && init.expression
              ? expand(sf, init.expression, new Set())
              : "";
        const expr = init && ts.isJsxExpression(init) ? init.expression : init;
        found.push({
          file: relative(ROOT, path),
          line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
          tag: roleText ? `${tag} role=${roleText}` : tag,
          classes,
          variants: expr ? variants(sf, expr, new Set()) : [""],
        });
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

/** Classes d'un élément (toutes variantes confondues), comme pour le survol. */
function classesOf(sf: ts.SourceFile, node: ts.JsxOpeningLikeElement): { classes: string; variants: string[] } {
  const init = attr(node, "className")?.initializer;
  if (!init) return { classes: "", variants: [""] };
  if (ts.isStringLiteral(init)) return { classes: init.text, variants: [init.text] };
  const expr = ts.isJsxExpression(init) ? init.expression : undefined;
  return expr ? { classes: expand(sf, expr, new Set()), variants: variants(sf, expr, new Set()) } : { classes: "", variants: [""] };
}

type Zone = { where: string; kind: "zone" | "case" | "désactivable"; classes: string; variants: string[]; ariaHidden: boolean };

const INTERACTIVE_TAGS = ["button", "a", "Link", "summary", "label", "input", "select", "textarea", "option"];

/** Zones cliquables non natives, cases à cocher et boutons radio, boutons désactivables. */
function zones(path: string): Zone[] {
  const sf = parse(path);
  const out: Zone[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      const where = `${relative(ROOT, path)}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} <${tag}>`;
      const hidden = attr(node, "aria-hidden")?.initializer;
      const ariaHidden = !!hidden && ((ts.isStringLiteral(hidden) && hidden.text === "true") || hidden.getText(sf) === "{true}");
      const intrinsic = /^[a-z]/.test(tag);
      if (intrinsic && !INTERACTIVE_TAGS.includes(tag) && attr(node, "onClick")) out.push({ where, kind: "zone", ariaHidden, ...classesOf(sf, node) });
      const type = attr(node, "type")?.initializer;
      if (tag === "input" && type && ts.isStringLiteral(type) && ["checkbox", "radio"].includes(type.text)) {
        out.push({ where, kind: "case", ariaHidden, ...classesOf(sf, node) });
      }
      if (tag === "button" && attr(node, "disabled")) out.push({ where, kind: "désactivable", ariaHidden, ...classesOf(sf, node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

const all = SCANNED.flatMap(walk).flatMap(clickables);
const allZones = SCANNED.flatMap(walk).flatMap(zones);
const has = (variant: string, cls: string) => new RegExp(`(^|[\\s"'\`{:])${cls}(?=$|[\\s"'\`}])`).test(variant);
const HOVER = /(^|[\s"'`{:])hover:/;

describe("survol : chaque élément cliquable", () => {
  it("l'analyse trouve bien les éléments cliquables (garde-fou du test lui-même)", () => {
    expect(all.length).toBeGreaterThan(10);
    const files = new Set(all.map((c) => c.file));
    for (const f of ["src/components/atelier/FileTree.tsx", "src/components/mission/MobileTabs.tsx", "src/components/terminal/Terminal.tsx", "src/components/settings/ThemePicker.tsx"]) {
      expect(files, f).toContain(f);
    }
  });

  it("porte une classe hover: dans chacune de ses variantes (sauf exceptions documentées)", () => {
    const missing = all
      .filter((c) => !(c.file in EXEMPT))
      .flatMap((c) => c.variants.filter((v) => !HOVER.test(v)).slice(0, 1).map((v) => `${c.file}:${c.line} <${c.tag}> « ${v.trim()} »`));
    expect(missing).toEqual([]);
  });

  it("le développement des variantes repère une branche sans survol", () => {
    const sf = ts.createSourceFile(
      "x.tsx",
      'const BASE = "p-2"; const on = true; const a = `${BASE} ${on ? "bg-sodium" : "hover:bg-trait"}`; const b = `hover:bg-trait ${on ? "x" : "y"}`;',
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const of = (name: string) => variants(sf, localInitializer(sf, name)!, new Set()).map((v) => HOVER.test(v));
    expect(of("a")).toEqual([false, true]);
    expect(of("b")).toEqual([true, true]);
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

describe("zones cliquables et curseurs", () => {
  it("l'analyse trouve les zones, les cases et les boutons désactivables (garde-fou du test lui-même)", () => {
    const kinds = new Set(allZones.map((z) => z.kind));
    expect(kinds).toEqual(new Set(["zone", "case", "désactivable"]));
    expect(allZones.some((z) => z.where.startsWith("src/components/terminal/Terminal.tsx"))).toBe(true);
  });

  it("un élément non interactif avec onClick a un survol et un curseur pointeur (sauf voile ou zone de texte)", () => {
    const bad = allZones
      .filter((z) => z.kind === "zone" && !z.ariaHidden)
      .flatMap((z) => z.variants.filter((v) => !has(v, "cursor-text") && !(HOVER.test(v) && has(v, "cursor-pointer"))).slice(0, 1).map(() => z.where));
    expect(bad).toEqual([]);
  });

  it("une case à cocher ou un bouton radio visible a un curseur pointeur", () => {
    const bad = allZones
      .filter((z) => z.kind === "case")
      .flatMap((z) => z.variants.filter((v) => !has(v, "sr-only") && !has(v, "cursor-pointer")).slice(0, 1).map(() => z.where));
    expect(bad).toEqual([]);
  });

  it("un bouton qui peut être désactivé a un curseur « interdit » une fois désactivé", () => {
    const bad = allZones
      .filter((z) => z.kind === "désactivable")
      .flatMap((z) => z.variants.filter((v) => !has(v, "disabled:cursor-not-allowed")).slice(0, 1).map(() => z.where));
    expect(bad).toEqual([]);
  });

  it("règle globale : curseur pointeur sur les boutons actifs, onglets, rôles cliquables, summary et libellés de case", () => {
    const css = readFileSync(join(SRC, "app/globals.css"), "utf8");
    const rule = /@layer base\s*\{[\s\S]*?([^{}]*)\{\s*cursor:\s*pointer;?\s*\}/.exec(css);
    expect(rule, "règle cursor: pointer dans @layer base").not.toBeNull();
    const selectors = rule![1];
    for (const s of ["button:not(:disabled)", '[role="tab"]', '[role="button"]', "summary", "label:has("]) expect(selectors).toContain(s);
  });

  it("le bouton du kit (Button) a un curseur « interdit » une fois désactivé, pour toutes ses variantes", () => {
    const source = readFileSync(join(SRC, "components/ui/Button.tsx"), "utf8");
    expect(source).toMatch(/const classes = `[^`]*\bdisabled:cursor-not-allowed\b/);
  });
});

describe("chaque variante de Button a un survol", () => {
  it.each(Object.entries(BUTTON_VARIANTS))("%s", (_variant, classes) => {
    expect(classes).toMatch(/(^|\s)hover:/);
    expect(nonTokenHoverColors(classes)).toEqual([]);
  });
});
