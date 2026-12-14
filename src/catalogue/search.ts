/**
 * Recherche dans le catalogue (navigateur, code maison) : titre, résumé, libellé de la thématique, libellés et
 * synonymes des étiquettes. Insensible aux accents, à la casse et à la ponctuation ; préfixes acceptés ;
 * tolérance d'une faute de frappe (distance d'édition 1, inversion de deux lettres voisines comprise) sur
 * les mots d'au moins 5 lettres.
 *
 * Classement : chaque mot de la requête doit se retrouver dans la mission (« et ») ; il vaut sa meilleure
 * correspondance, champ × qualité (voir `FIELD_WEIGHT` et `QUALITY`), et le score est la somme sur les mots.
 * Un mot entier passe devant un préfixe, lui-même devant une faute ; le titre devant les libellés, puis le
 * résumé, puis les synonymes. Pour ne pas noyer les titres :
 * - un mot d'une lettre (« s ») ne cherche que dans le titre et les libellés (en préfixe) ;
 * - un synonyme court (3 lettres au plus : ls, cd, su, for…) ne correspond qu'à un mot entier de la requête,
 *   jamais en préfixe (« fo » ne trouve pas « for ») ; un synonyme n'est jamais le préfixe d'un mot de la
 *   requête (« sudo » ne trouve pas « su »).
 */

import { ETIQUETTES, type Etiquette, type EtiquetteId } from "./etiquettes";
import type { Statut } from "./filters";
import { THEMATIQUE_LABEL, type Format, type Niveau, type ThematiqueId } from "./thematiques";

/** Forme minimale d'une mission du catalogue : une `MissionDefinition` comme une `DashboardMission`. */
export interface CatalogueItem {
  id: string;
  title: string;
  summary: string;
  order: number;
  thematique: ThematiqueId;
  niveau: Niveau;
  format: Format;
  etiquettes: readonly EtiquetteId[];
  /** Statut du joueur (tableau de bord) ; absent pour une définition de mission. */
  state?: Statut;
}

/** Longueur maximale d'une recherche, en caractères. */
export const MAX_QUERY_LENGTH = 100;

/**
 * Minuscules, sans accents (ligatures œ/æ dépliées), apostrophes et ponctuation remplacées par une espace,
 * espaces fusionnées, sans espace au début ni à la fin.
 */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Mots vides, ignorés dans la requête et dans les champs. */
const STOP_WORDS = new Set(["le", "la", "les", "un", "une", "de", "des", "du", "et", "ou", "en", "au", "aux", "qu"]);

type FieldKind = "title" | "label" | "summary" | "synonyme";

const FIELD_WEIGHT: Record<FieldKind, number> = { title: 10, label: 7, summary: 4, synonyme: 3 };
const QUALITY = { exact: 10, prefix: 5, fuzzy: 3 } as const;

/** Longueur maximale d'un synonyme « court » (ne correspond qu'à un mot entier de la requête). */
const SHORT_SYNONYM = 3;
/** Longueur minimale d'un mot de la requête pour tolérer une faute. */
const FUZZY_MIN = 5;

/** Mots d'un champ : les mots d'une lettre et les mots vides ne servent pas à chercher. */
function tokens(text: string): string[] {
  return normalize(text)
    .split(" ")
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

/** `a` et `b` à distance d'édition 1 au plus (insertion, suppression, substitution, inversion de voisines). */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** Le mot `w` est à une faute du mot `t` ou d'un de ses débuts (« permision » → « permissions »). */
function fuzzyMatch(w: string, t: string): boolean {
  for (let len = w.length - 1; len <= w.length + 1 && len <= t.length; len++) {
    if (withinOneEdit(w, t.slice(0, len))) return true;
  }
  return false;
}

/** Qualité de la correspondance du mot `w` de la requête avec le mot `t` d'un champ (0 : aucune). */
function quality(w: string, t: string, kind: FieldKind): number {
  if (t === w) return QUALITY.exact;
  if (kind === "synonyme" && t.length <= SHORT_SYNONYM) return 0;
  if (t.startsWith(w)) return QUALITY.prefix;
  if (w.length >= FUZZY_MIN && fuzzyMatch(w, t)) return QUALITY.fuzzy;
  return 0;
}

interface Field {
  kind: FieldKind;
  tokens: string[];
}

/**
 * Champs normalisés, gardés par vocabulaire puis par mission : la page Missions cherche à chaque frappe (liste
 * et nombres par valeur) sans renormaliser tout le catalogue. Les missions sont traitées comme immuables.
 */
const fieldCache = new WeakMap<readonly Etiquette[], { byId: Map<string, Etiquette>; fields: WeakMap<CatalogueItem, Field[]> }>();

function fieldsOf(item: CatalogueItem, vocab: readonly Etiquette[]): Field[] {
  let cache = fieldCache.get(vocab);
  if (!cache) {
    cache = { byId: new Map(vocab.map((e) => [e.id, e])), fields: new WeakMap() };
    fieldCache.set(vocab, cache);
  }
  let fields = cache.fields.get(item);
  if (!fields) {
    fields = buildFields(item, cache.byId);
    cache.fields.set(item, fields);
  }
  return fields;
}

function buildFields(item: CatalogueItem, vocab: ReadonlyMap<string, Etiquette>): Field[] {
  const labels = [THEMATIQUE_LABEL[item.thematique] ?? ""];
  const synonymes: string[] = [];
  for (const id of item.etiquettes) {
    const e = vocab.get(id);
    if (!e) continue;
    labels.push(e.label);
    synonymes.push(...e.synonymes);
  }
  const field = (kind: FieldKind, texts: string[]): Field => ({ kind, tokens: [...new Set(texts.flatMap(tokens))] });
  return [field("title", [item.title]), field("label", labels), field("summary", [item.summary]), field("synonyme", synonymes)];
}

/** Meilleure correspondance du mot `w` dans les champs (0 : absent). */
function wordScore(w: string, fields: Field[]): number {
  let best = 0;
  for (const f of fields) {
    // Une lettre : titre et libellés seulement.
    if (w.length === 1 && f.kind !== "title" && f.kind !== "label") continue;
    const weight = FIELD_WEIGHT[f.kind];
    if (weight * QUALITY.exact <= best) continue;
    for (const t of f.tokens) {
      const s = weight * quality(w, t, f.kind);
      if (s > best) best = s;
    }
  }
  return best;
}

/**
 * Mots de la requête, sans doublon. Les mots vides sont toujours écartés (absents des champs, ils ne
 * trouveraient rien : « le » seul vaut une recherche vide, « le s » cherche « s ») ; les mots d'une lettre,
 * seulement s'il reste un mot plus long.
 */
function queryWords(q: string): string[] {
  const words = [...new Set(normalize(q.slice(0, MAX_QUERY_LENGTH * 4)).slice(0, MAX_QUERY_LENGTH).split(" "))].filter(
    (w) => w !== "" && !STOP_WORDS.has(w),
  );
  const meaningful = words.filter((w) => w.length > 1);
  return meaningful.length > 0 ? meaningful : words;
}

/** La recherche `q` contient au moins un mot. */
export function hasQuery(q: string): boolean {
  return queryWords(q).length > 0;
}

/**
 * Missions qui contiennent tous les mots de `q`, triées par score décroissant puis par ordre. Sans mot dans
 * `q` : toutes, score 0, par ordre. `vocab` : vocabulaire des étiquettes (celui du catalogue par défaut).
 */
export function searchMissions<T extends CatalogueItem>(
  items: readonly T[],
  q: string,
  vocab: readonly Etiquette[] = ETIQUETTES,
): { item: T; score: number }[] {
  const words = queryWords(q);
  const byOrder = (a: { item: T; score: number }, b: { item: T; score: number }) =>
    b.score - a.score || a.item.order - b.item.order;
  if (words.length === 0) return items.map((item) => ({ item, score: 0 })).sort(byOrder);

  const results: { item: T; score: number }[] = [];
  for (const item of items) {
    const fields = fieldsOf(item, vocab);
    let score = 0;
    for (const w of words) {
      const s = wordScore(w, fields);
      if (s === 0) {
        score = 0;
        break;
      }
      score += s;
    }
    if (score > 0) results.push({ item, score });
  }
  return results.sort(byOrder);
}
