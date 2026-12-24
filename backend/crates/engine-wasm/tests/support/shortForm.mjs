// Forme courte des très gros résultats du corpus : « Très gros résultats » de `backend/corpus/README.md`.
const MAX_TEXT_BYTES = 8192;
const MAX_LIST_LENGTH = 200;
/** Caractères gardés à chaque bout d'un texte, éléments gardés à chaque bout d'une liste. */
const TEXT_EDGE = 100;
const LIST_EDGE = 3;

/** `actual`, avec la forme courte partout où `expected` l'emploie. */
export function inShortFormOf(expected, actual) {
  if (typeof expected !== "object" || expected === null) return actual;
  if (typeof expected.fnv1a32 === "string") {
    if (typeof actual === "string") return shortText(actual);
    if (Array.isArray(actual)) return shortList(actual);
  }
  if (Array.isArray(actual)) return actual.map((item, index) => inShortFormOf(expected[index], item));
  if (typeof actual !== "object" || actual === null) return actual;
  return Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, inShortFormOf(expected[key], value)]));
}

function shortText(text) {
  const bytes = Buffer.byteLength(text);
  if (bytes <= MAX_TEXT_BYTES) return text;
  const characters = Array.from(text);
  const edge = (part) => part.join("");
  return {
    bytes,
    fnv1a32: fnv1a32(text),
    start: edge(characters.slice(0, TEXT_EDGE)),
    end: edge(characters.slice(-TEXT_EDGE)),
  };
}

function shortList(items) {
  if (items.length <= MAX_LIST_LENGTH) return items;
  return {
    count: items.length,
    fnv1a32: fnv1a32(items.map((item) => `${sortedJson(item)}\n`).join("")),
    first: items.slice(0, LIST_EDGE),
    last: items.slice(-LIST_EDGE),
  };
}

const sortedJson = (value) => JSON.stringify(value, (_, inner) => (isRecord(inner) ? withSortedKeys(inner) : inner));
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const withSortedKeys = (record) => Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));

export function fnv1a32(text) {
  let hash = 0x811c9dc5;
  for (const byte of Buffer.from(text)) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}
