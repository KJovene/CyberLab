/**
 * Règle « layers » : refuse les imports que l'architecture interdit. La couche d'un fichier est son dossier sous
 * `src/` ; `main.tsx`, à la racine de `src/`, assemble tout et n'a pas de limite.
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

/** @type {import("eslint").Rule.RuleModule} */
export const layers = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      layer: "« {{from}} » ne peut pas importer « {{to}} » (couches : voir frontend/README.md).",
      package: "« {{from}} » n'importe aucune bibliothèque : « {{name}} » est refusé.",
    },
  },
  create(context) {
    const src = path.join(context.cwd, "src");
    const from = layerOf(context.filename, src);
    const allowed = from === null ? undefined : ALLOWED[from];
    if (from === null || !allowed) return {};

    /** @param {import("estree").Node | null | undefined} source */
    const check = (source) => {
      if (source?.type !== "Literal" || typeof source.value !== "string") return;
      const name = source.value;
      if (!name.startsWith("@/") && !name.startsWith(".")) {
        if (!allowed.packages && !TEST_FILE.test(context.filename)) context.report({ node: source, messageId: "package", data: { from, name } });
        return;
      }
      const target = name.startsWith("@/") ? path.join(src, name.slice(2)) : path.resolve(path.dirname(context.filename), name);
      const to = layerOf(target, src);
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
    };
  },
};
