/** Limites d'une partie sauvegardée, partagées par la validation serveur et le terminal. */
export const MAX_ACTIONS = 2000;
export const MAX_COMMAND_LENGTH = 500;

/**
 * Plafond du corps d'une sauvegarde, en octets : 2 000 actions dont chaque commande de 500 unités
 * UTF-16 pèse au pire 6 octets par unité une fois en JSON (caractère de contrôle échappé en `\u00XX` ;
 * un caractère non ASCII pèse au plus 3 octets par unité), plus l'enveloppe de chaque action et du corps.
 * Les limites par action (2 000 / 500) restent vérifiées élément par élément.
 */
export const MAX_RUN_BODY_BYTES = MAX_ACTIONS * (MAX_COMMAND_LENGTH * 6 + 64) + 1024;
