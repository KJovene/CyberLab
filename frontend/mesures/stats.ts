/** Durées en millisecondes, une par essai. */
export type Series = Map<string, number[]>;

export function add(series: Series, name: string, value: number): void {
  series.set(name, [...(series.get(name) ?? []), value]);
}

/** Valeur sous laquelle se trouve la part `share` des essais (interpolée entre deux essais). */
function quantile(sorted: readonly number[], share: number): number {
  const position = (sorted.length - 1) * share;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

const format = (ms: number) => ms.toFixed(ms < 10 ? 2 : ms < 100 ? 1 : 0).replace(".", ",");

/** Tableau Markdown : médiane, 90e centile et étendue de chaque mesure. */
export function toTable(series: Series): string {
  const rows = [...series].map(([name, values]) => {
    const sorted = values.toSorted((a, b) => a - b);
    const [median, p90, min, max] = [0.5, 0.9, 0, 1].map((share) => format(quantile(sorted, share)));
    return `| ${name} | ${median} | ${p90} | ${min} – ${max} | ${values.length} |`;
  });
  return ["| Mesure | médiane (ms) | 90e centile | min – max | essais |", "|---|---|---|---|---|", ...rows].join("\n");
}
