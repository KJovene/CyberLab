/** Sortie maximale d'une commande (caractères). */
export const MAX_OUTPUT = 1024 * 1024;
/**
 * Travail de fichiers d'une ligne de commande (nœuds parcourus ou copiés, commandes lancées par
 * `find -exec`) : borne le temps d'une ligne en jeu comme au rejeu, scripts et `-exec` compris.
 */
export const MAX_LINE_WORK = 100_000;
