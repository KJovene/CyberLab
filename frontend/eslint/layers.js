/**
 * Règle « layers » : refuse les imports que l'architecture interdit. La couche d'un fichier est son dossier sous
 * `src/` ; `src/main.tsx` assemble tout et n'a pas de limite. Tout autre fichier hors d'une couche est refusé.
 */
import path from "node:path";

/** @typedef {{ layers: readonly string[], packages: boolean }} Allowed */

/** @type {Readonly<Record<string, Allowed>>} Ce que chaque couche peut importer, en plus d'elle-même. */
const ALLOWED = {
  domain: { layers: [], packages: false },
  application: { layers: ["domain"], packages: false },
  infrastructure: { layers: ["application", "domain"], packages: true },
  presentation: { layers: ["application", "domain"], packages: true },
};

const ASSEMBLY = "main.tsx";
const TEST_FILE = /\.test\.tsx?$/;

/**
 * Premier dossier sous `src/`, `null` hors de `src/`.
 * @param {string} file
 * @param {string} src
 */
function layerOf(file, src) {
  const relative = path.relative(src, file);
  return relative.startsWith("..") || path.isAbsolute(relative) ? null : (relative.split(path.sep)[0] ?? null);
}

/**
 * Texte d'une chaîne fixe, `null` si elle est calculée.
 * @param {import("estree").Node} node
 */
function fixedText(node) {
  if (node.type === "Literal") return typeof node.value === "string" ? node.value : null;
  return node.type === "TemplateLiteral" && node.expressions.length === 0 ? (node.quasis[0].value.cooked ?? null) : null;
}

/** @type {import("eslint").Rule.RuleModule} */
export const layers = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      layer: "« {{from}} » ne peut pas importer « {{to}} » (couches : voir frontend/README.md).",
      package: "« {{from}} » n'importe aucune bibliothèque : « {{name}} » est refusé.",
      computed: "Import calculé : sa couche ne peut pas être vérifiée.",
      place: "Ce fichier n'est dans aucune couche : range-le dans domain, application, infrastructure ou presentation.",
    },
  },
  create(context) {
    const src = path.join(context.cwd, "src");
    const from = layerOf(context.filename, src);
    if (from === null || from === ASSEMBLY) return {};
    const allowed = ALLOWED[from];
    if (!allowed) return { Program: (node) => context.report({ node, messageId: "place" }) };

    /** Fichier du projet désigné par un import, `null` pour une bibliothèque. @param {string} name */
    const projectFile = (name) => {
      if (name.startsWith("@/")) return path.join(src, name.slice(2));
      if (name.startsWith("/")) return path.join(context.cwd, name);
      return name.startsWith(".") ? path.resolve(path.dirname(context.filename), name) : null;
    };

    /** @param {import("estree").Node | null | undefined} source */
    const check = (source) => {
      if (!source) return;
      const name = fixedText(source);
      if (name === null) {
        context.report({ node: source, messageId: "computed" });
        return;
      }
      const file = projectFile(name);
      if (file === null) {
        if (!allowed.packages && !TEST_FILE.test(context.filename)) context.report({ node: source, messageId: "package", data: { from, name } });
        return;
      }
      const to = layerOf(file, src);
      if (to !== from && (to === null || !allowed.layers.includes(to))) {
        context.report({ node: source, messageId: "layer", data: { from, to: to ?? name } });
      }
    };

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      /** `import("…").Type` @param {{ source: import("estree").Node }} node */
      TSImportType: (node) => check(node.source),
      /** `import.meta.glob("…")`, propre à Vite. @param {import("estree").CallExpression} node */
      "CallExpression[callee.object.type='MetaProperty'][callee.property.name='glob']": (node) => check(node.arguments[0]),
    };
  },
};
