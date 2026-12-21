/**
 * Forme courte des très grosses sorties et des très longues listes d'événements : leur taille, leur empreinte,
 * leur début et leur fin. Un moteur comparé au corpus applique la même transformation à son propre résultat.
 * Format et exemple : `backend/corpus/README.md`.
 */

/** Au-delà de cette taille (octets UTF-8), un texte est remplacé par sa forme courte. */
export const MAX_TEXT_BYTES = 8192;
/** Au-delà de ce nombre, une liste d'événements est remplacée par sa forme courte. */
export const MAX_EVENTS_LISTED = 200;
/** Caractères gardés au début et à la fin d'un texte. */
const TEXT_EDGE = 100;
/** Événements gardés au début et à la fin d'une liste. */
const LIST_EDGE = 3;

export type ShortText = { bytes: number; fnv1a32: string; start: string; end: string };
export type ShortList<T> = { count: number; fnv1a32: string; first: T[]; last: T[] };

/** Empreinte FNV-1a de 32 bits, en 8 chiffres hexadécimaux : elle repère une différence, elle ne protège rien. */
export function fnv1a32(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function shortText(text: string): string | ShortText {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= MAX_TEXT_BYTES) return text;
  const chars = [...text];
  return { bytes: bytes.length, fnv1a32: fnv1a32(bytes), start: chars.slice(0, TEXT_EDGE).join(""), end: chars.slice(-TEXT_EDGE).join("") };
}

/** Objet plat en JSON, clés triées, sans espace. */
const canonical = (item: object) => JSON.stringify(Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))));

export function shortList<T extends object>(items: T[]): T[] | ShortList<T> {
  if (items.length <= MAX_EVENTS_LISTED) return items;
  const text = items.map((item) => `${canonical(item)}\n`).join("");
  return { count: items.length, fnv1a32: fnv1a32(Buffer.from(text, "utf8")), first: items.slice(0, LIST_EDGE), last: items.slice(-LIST_EDGE) };
}

/** Une sortie dont chaque texte trop long est remplacé par sa forme courte. */
export function shortOutput(output: unknown): unknown {
  if (typeof output === "string") return shortText(output);
  if (Array.isArray(output)) return output.map(shortOutput);
  if (output === null || typeof output !== "object") return output;
  return Object.fromEntries(Object.entries(output).map(([key, value]) => [key, shortOutput(value)]));
}
