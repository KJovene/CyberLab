/**
 * Filtres du catalogue, portés par l'adresse de la page Missions
 * (`?q=…&thematique=web,reseau&niveau=1,2&format=outil&outil=nmap&notion=…&statut=nouvelle`) : lecture et
 * écriture, application, nombre de missions par valeur, et sections de la vue sans filtre.
 * Au sein d'un critère les valeurs se combinent en « ou », entre critères (recherche comprise) en « et ».
 */

import { ETIQUETTES, type EtiquetteId } from "./etiquettes";
import { PARCOURS, type ParcoursId } from "./parcours";
import { hasQuery, MAX_QUERY_LENGTH, searchMissions, type CatalogueItem } from "./search";
import { FORMAT_LABEL, THEMATIQUES, type Format, type Niveau, type ThematiqueId } from "./thematiques";

/** Statut d'une mission pour le joueur (calculé par le serveur, `DashboardMission.state`). */
export type Statut = "nouvelle" | "en-cours" | "terminee";

export const STATUT_LABEL: Record<Statut, string> = { nouvelle: "À faire", "en-cours": "En cours", terminee: "Terminée" };

export type Filters = {
  q: string;
  thematique: ThematiqueId[];
  niveau: Niveau[];
  format: Format[];
  outil: EtiquetteId[];
  notion: EtiquetteId[];
  statut: Statut[];
};

/** Critères à valeurs multiples, dans l'ordre des paramètres de l'adresse. */
export type Criterion = Exclude<keyof Filters, "q">;
export const CRITERIA: readonly Criterion[] = ["thematique", "niveau", "format", "outil", "notion", "statut"];

/** Valeurs possibles de chaque critère, dans l'ordre d'affichage (celui du catalogue). */
const VALUES: { [C in Criterion]: readonly Filters[C][number][] } = {
  thematique: THEMATIQUES.map((t) => t.id),
  niveau: [1, 2, 3, 4],
  format: Object.keys(FORMAT_LABEL) as Format[],
  outil: ETIQUETTES.filter((e) => e.type === "outil").map((e) => e.id),
  notion: ETIQUETTES.filter((e) => e.type === "notion").map((e) => e.id),
  statut: ["nouvelle", "en-cours", "terminee"],
};

/**
 * Écriture d'une valeur dans l'adresse quand elle diffère de l'identifiant (Ruling P9-R3 : `statut=a-faire`,
 * libellé « À faire », pour l'état `nouvelle`). L'identifiant reste lu (`statut=nouvelle`).
 */
const URL_VALUE: Partial<Record<Criterion, Record<string, string>>> = { statut: { nouvelle: "a-faire" } };
const urlValue = (c: Criterion, v: string) => URL_VALUE[c]?.[v] ?? v;
const fromUrl = (c: Criterion, s: string) =>
  Object.entries(URL_VALUE[c] ?? {}).find(([, written]) => written === s)?.[0] ?? s;

export function emptyFilters(): Filters {
  return { q: "", thematique: [], niveau: [], format: [], outil: [], notion: [], statut: [] };
}

/** Une recherche (avec au moins un mot) ou un critère est actif. */
export function hasFilters(f: Filters): boolean {
  return hasQuery(f.q) || CRITERIA.some((c) => f[c].length > 0);
}

/** Les `MAX_QUERY_LENGTH` premiers caractères (sans couper un caractère hors du plan de base). */
function truncateQuery(q: string): string {
  if (q.length <= MAX_QUERY_LENGTH) return q;
  return Array.from(q).slice(0, MAX_QUERY_LENGTH).join("");
}

/** Valeurs connues de `wanted`, sans doublon, dans l'ordre du catalogue. */
function canonical<C extends Criterion>(c: C, wanted: ReadonlySet<string>): Filters[C] {
  return VALUES[c].filter((v) => wanted.has(String(v))) as Filters[C];
}

/** Lit les filtres de l'adresse ; une valeur inconnue est ignorée, `q` tronqué à 100 caractères. */
export function parseFilters(params: URLSearchParams): Filters {
  const f = emptyFilters();
  f.q = truncateQuery(params.get("q") ?? "");
  for (const c of CRITERIA) {
    const raw = params
      .getAll(c)
      .flatMap((v) => v.split(","))
      .map((s) => s.trim().toLowerCase())
      .map((s) => fromUrl(c, s));
    Object.assign(f, { [c]: canonical(c, new Set(raw)) });
  }
  return f;
}

/**
 * Écrit les filtres pour l'adresse (sans « ? », chaîne vide sans filtre) : paramètres dans l'ordre de
 * `CRITERIA` après `q`, valeurs connues dans l'ordre du catalogue séparées par des virgules (`nouvelle` écrit
 * `a-faire`).
 * `parseFilters(new URLSearchParams(serializeFilters(f)))` redonne `f` (rangé).
 */
export function serializeFilters(f: Filters): string {
  const parts: string[] = [];
  const q = truncateQuery(f.q);
  if (q !== "") parts.push(`q=${encodeURIComponent(q)}`);
  for (const c of CRITERIA) {
    const values = canonical(c, new Set(f[c].map(String)));
    if (values.length > 0) parts.push(`${c}=${values.map((v) => urlValue(c, String(v))).join(",")}`);
  }
  return parts.join("&");
}

/** La mission a la valeur `v` du critère `c`. */
function has(item: CatalogueItem, c: Criterion, v: Filters[Criterion][number]): boolean {
  switch (c) {
    case "thematique":
      return item.thematique === v;
    case "niveau":
      return item.niveau === v;
    case "format":
      return item.format === v;
    case "outil":
    case "notion":
      return (item.etiquettes as readonly unknown[]).includes(v);
    case "statut":
      return item.state === v;
  }
}

/** La mission passe chaque critère actif, sauf `skip` (« ou » au sein d'un critère). */
function passes(item: CatalogueItem, f: Filters, skip?: Criterion): boolean {
  return CRITERIA.every((c) => c === skip || f[c].length === 0 || (f[c] as readonly Filters[Criterion][number][]).some((v) => has(item, c, v)));
}

/**
 * Missions qui passent la recherche et les critères : par pertinence s'il y a une recherche, sinon par niveau
 * puis par ordre.
 */
export function applyFilters<T extends CatalogueItem>(items: readonly T[], f: Filters): T[] {
  if (hasQuery(f.q)) return searchMissions(items, f.q).flatMap(({ item }) => (passes(item, f) ? [item] : []));
  return items.filter((item) => passes(item, f)).sort((a, b) => a.niveau - b.niveau || a.order - b.order);
}

export type FacetCounts = { [C in Criterion]: { value: Filters[C][number]; count: number }[] };

/**
 * Pour chaque critère, les valeurs présentes dans au moins une mission de `items` ou choisies dans `f` (une
 * valeur tapée dans l'adresse que nulle mission n'a reste décochable), dans l'ordre du catalogue, et le nombre de missions qui l'ont parmi celles qui passent la recherche et les autres critères (peut être
 * 0 : une valeur choisie reste proposée).
 */
export function facetCounts<T extends CatalogueItem>(items: readonly T[], f: Filters): FacetCounts {
  const found = hasQuery(f.q) ? searchMissions(items, f.q).map((r) => r.item) : items;
  const counts = {} as Record<Criterion, { value: Filters[Criterion][number]; count: number }[]>;
  for (const c of CRITERIA) {
    const others = found.filter((item) => passes(item, f, c));
    counts[c] = VALUES[c]
      .filter((v) => (f[c] as readonly unknown[]).includes(v) || items.some((item) => has(item, c, v)))
      .map((value) => ({ value, count: others.filter((item) => has(item, c, value)).length }));
  }
  return counts as FacetCounts;
}

export type Section<T> =
  | { kind: "parcours"; id: ParcoursId; titre: string; description: string; items: T[] }
  | { kind: "thematique"; id: ThematiqueId; titre: string; description: string; items: T[] };

/**
 * Vue sans recherche ni filtre : les parcours dans l'ordre de `PARCOURS` (missions dans l'ordre du parcours),
 * puis, pour les missions hors parcours, une section par thématique dans l'ordre de `THEMATIQUES` (missions
 * par ordre). Les sections vides sont omises.
 */
export function sections<T extends CatalogueItem>(items: readonly T[]): Section<T>[] {
  const byId = new Map(items.map((m) => [m.id, m]));
  const inParcours = new Set(PARCOURS.flatMap((p) => p.missions));
  const out: Section<T>[] = [];
  for (const p of PARCOURS) {
    const list = p.missions.flatMap((id) => byId.get(id) ?? []);
    if (list.length > 0) out.push({ kind: "parcours", id: p.id, titre: p.titre, description: p.description, items: list });
  }
  const rest = items.filter((m) => !inParcours.has(m.id)).sort((a, b) => a.order - b.order);
  for (const t of THEMATIQUES) {
    const list = rest.filter((m) => m.thematique === t.id);
    if (list.length > 0) out.push({ kind: "thematique", id: t.id, titre: t.label, description: t.description, items: list });
  }
  return out;
}
