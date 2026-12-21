import type { Random } from "../random";

/** Fabrique une ligne de commande. */
export type LineGenerator = (random: Random) => string;

const inSingleQuotes = (word: string) => `'${word.replace(/'/g, "'\\''")}'`;
/** Le « ! » reste entre apostrophes : ailleurs, il rappellerait l'historique. */
const inDoubleQuotes = (word: string) => `"${word.replace(/[\\$`"]/g, "\\$&").replace(/!/g, `"'!'"`)}"`;

/** Écrit `word` d'une des façons que bash comprend : nu si possible, entre guillemets ou échappé. */
export function quoted(random: Random, word: string): string {
  switch (random.int(5)) {
    case 0:
      return inSingleQuotes(word);
    case 1:
      return inDoubleQuotes(word);
    case 2:
      return [...word].map((c) => (/[A-Za-z0-9]/.test(c) && random.int(3) > 0 ? c : `\\${c}`)).join("");
    default:
      return /^[A-Za-z0-9_./:@%+=,é🔑-]+$/.test(word) ? word : inSingleQuotes(word);
  }
}
