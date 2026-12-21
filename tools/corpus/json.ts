/** Écritures en JSON partagées par les fichiers du corpus et par leurs empreintes. */

/** Objet plat en JSON, sans espace, clés triées. */
export const canonical = (item: object) => JSON.stringify(Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))));

/** Objet en JSON : une ligne par champ, et une par élément de ses listes. */
export function byLines(value: object): string {
  const lines = (items: readonly unknown[]) => `[\n${items.map((item) => `    ${JSON.stringify(item)}`).join(",\n")}\n  ]`;
  const fields = Object.entries(value).map(([name, field]) => {
    const isList = Array.isArray(field) && field.length > 0;
    return `  ${JSON.stringify(name)}: ${isList ? lines(field) : JSON.stringify(field)}`;
  });
  return `{\n${fields.join(",\n")}\n}\n`;
}
