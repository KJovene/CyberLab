/** Longueur maximale d'une ligne, en unités UTF-16 : la limite du serveur. */
export const MAX_COMMAND_LENGTH = 500;

const graphemes = new Intl.Segmenter("fr", { granularity: "grapheme" });

/** Début de `text`, sur `max` unités UTF-16 au plus, sans couper un caractère affiché (emoji composé compris). */
function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, graphemes.segment(text).containing(max)?.index ?? max);
}

/**
 * Ligne ramenée à `MAX_COMMAND_LENGTH`. Ce qui dépasse est retiré de ce qui vient d'être saisi, juste avant le
 * curseur : la fin de la ligne, déjà tapée, ne bouge pas.
 */
export function limitCommandLine(text: string, caret = text.length): { text: string; caret: number } {
  const after = text.slice(caret);
  const before = truncate(text.slice(0, caret), MAX_COMMAND_LENGTH - after.length);
  return { text: before + after, caret: before.length };
}
