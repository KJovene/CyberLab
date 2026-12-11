/**
 * Bornes du shell (rejeu serveur et navigateur) : au-delà, la commande échoue avec `limitMessage` et le
 * code 1, sans rien produire de faux.
 */

/** Itérations de boucles `for` pour toute une ligne (boucles imbriquées et substitutions comprises). */
export const MAX_LOOP_ITERATIONS = 1000;
/** Substitutions de commande `$(…)` imbriquées. */
export const MAX_SUBSTITUTION_DEPTH = 8;
/**
 * Imbrication de tout le moteur (Ruling P7-R20) : un seul compteur pour chaque chemin récursif (scripts,
 * `bash -c`, `source`, `$(…)`, boucles `for`, `find -exec`, `xargs`, `sudo commande`). Bien en dessous de
 * la pile JavaScript du navigateur comme du processus de rejeu : au-delà, toute la ligne s'arrête.
 */
export const MAX_NESTING = 64;
/** Ce que compte `MAX_NESTING` (message de la borne). */
export const NESTING_WHAT = "niveau d'imbrication (scripts, bash -c, source, $(…), for, xargs, find -exec)";
/** Scripts imbriqués (`bash f`, `./f`, `source f` lancés par un script), Review Focus 4. */
export const MAX_SCRIPT_DEPTH = 8;
/** Commandes exécutées par les scripts d'une même ligne tapée (scripts imbriqués compris). */
export const MAX_SCRIPT_COMMANDS = 10_000;
/** Taille d'un script exécuté (caractères) : celle d'un fichier écrit depuis l'onglet Code. */
export const MAX_SCRIPT_CHARS = 100_000;
/** Accolades imbriquées les unes dans les autres (`{a,{b,{c,…}}}`). */
export const MAX_BRACE_DEPTH = 64;
/** Groupes d'accolades en cours sur un même mot (côte à côte ou imbriqués : `{1..1}{1..1}…`). */
export const MAX_BRACE_GROUPS = 256;
/** Mots produits par les accolades d'un mot (`{1..5}`, `{a,b}{c,d}`). */
export const MAX_BRACE_ITEMS = 1000;
/** Chemins trouvés par un motif (`*`, `?`, `[…]`). */
export const MAX_GLOB_MATCHES = 1000;
/** Mots d'une commande après développement. */
export const MAX_WORDS_PER_COMMAND = 4096;
/**
 * Caractères produits par le développement d'une commande (tous ses mots, cibles de redirection et
 * affectations) : borne aussi la taille d'une variable. Égal à la sortie maximale d'une commande.
 */
export const MAX_EXPANDED_CHARS = 1024 * 1024;
/**
 * Longueur d'une valeur (et d'un motif) quand `${X%…}` / `${X#…}` doit essayer chaque position avec un
 * motif quelconque (coût quadratique) ; les formes simples (`*.txt`, `abc*`, sans joker) sont linéaires.
 */
export const MAX_PATTERN_VALUE = 4096;
/** Évaluations `$((…))` imbriquées en cours, variables comprises (pile JavaScript bornée, P7-R23). */
export const MAX_ARITH_EVAL_DEPTH = 256;
/** Caractères d'une expression `$((…))` (et de la valeur d'une variable qu'elle évalue). */
export const MAX_ARITH_LENGTH = 4096;
/** Parenthèses et opérateurs unaires imbriqués d'une expression `$((…))`. */
export const MAX_ARITH_NESTING = 64;
/**
 * Travail d'un `$((…))` : caractères analysés à tous les niveaux (la valeur d'une variable est analysée à
 * chaque référence) plus un par variable évaluée. Une expression légitime fait au plus 4 096 caractères
 * et cite quelques variables : 16 fois cette taille suffit ; un éventail de références (`C=B+B+…`,
 * `B=A+A+…`) dépasse la borne en quelques millisecondes au lieu de multiplier le travail.
 */
export const MAX_ARITH_WORK = 65536;
/** Même travail pour toute une ligne (une boucle de 1 000 compteurs usuels en consomme moins de 100 000). */
export const MAX_ARITH_LINE_WORK = 1024 * 1024;
/**
 * Étapes de comparaison d'un motif quelconque dans `${X#…}` / `${X%…}` pour toute une ligne (boucles
 * comprises ; chaque position essayée peut coûter longueur × motif) ; les motifs simples sont linéaires
 * et n'en consomment pas.
 */
export const MAX_PATTERN_STEPS = 16 * 1024 * 1024;
/**
 * Ligne développée par l'historique (`!!`, `!n`) : c'est elle qui est journalisée, elle reste donc sous la
 * borne d'une ligne tapée (`MAX_COMMAND_LENGTH`, src/lib/limits.ts, vérifiée par la validation serveur).
 */
export const MAX_HISTORY_LINE = 500;

/** Texte d'une borne dépassée (sans le préfixe `bash: `). */
export function limitText(what: string, n: number): string {
  return `(CyberLab) ${what} limité à ${n}`;
}

/** Message d'une borne dépassée. */
export function limitMessage(what: string, n: number): string {
  return `bash: ${limitText(what, n)}`;
}

/** Borne dépassée : toute la ligne s'arrête (même depuis une substitution), avec ce message et le code 1. */
export class LimitExceeded extends Error {}
