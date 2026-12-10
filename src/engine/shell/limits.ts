/**
 * Bornes du shell (rejeu serveur et navigateur) : au-delà, la commande échoue avec `limitMessage` et le
 * code 1, sans rien produire de faux.
 */

/** Itérations de boucles `for` pour toute une ligne (boucles imbriquées et substitutions comprises). */
export const MAX_LOOP_ITERATIONS = 1000;
/** Substitutions de commande `$(…)` imbriquées. */
export const MAX_SUBSTITUTION_DEPTH = 8;
/** Mots produits par les accolades d'un mot (`{1..5}`, `{a,b}{c,d}`). */
export const MAX_BRACE_ITEMS = 1000;
/** Chemins trouvés par un motif (`*`, `?`, `[…]`). */
export const MAX_GLOB_MATCHES = 1000;
/** Mots d'une commande après développement. */
export const MAX_WORDS_PER_COMMAND = 4096;
/** Longueur d'une valeur filtrée par un motif (`${X%…}`, `${X#…}` : coût quadratique). */
export const MAX_PATTERN_VALUE = 4096;
/**
 * Ligne développée par l'historique (`!!`, `!n`) : c'est elle qui est journalisée, elle reste donc sous la
 * borne d'une ligne tapée (`MAX_COMMAND_LENGTH`, src/lib/limits.ts, vérifiée par la validation serveur).
 */
export const MAX_HISTORY_LINE = 500;

/** Message d'une borne dépassée. */
export function limitMessage(what: string, n: number): string {
  return `bash: (CyberLab) ${what} limité à ${n}`;
}
