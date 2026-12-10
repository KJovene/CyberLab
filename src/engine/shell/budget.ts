/** Rejeu interrompu : le budget de temps est dépassé. */
export class ReplayBudgetError extends Error {
  constructor() {
    super("Budget de rejeu dépassé.");
    this.name = "ReplayBudgetError";
  }
}

/**
 * Le shell dans lequel tournait une commande a été fermé pendant qu'elle s'exécutait (un de ses
 * processus a été tué, `kill -9 $$`) : comme le SIGHUP qui emporte les processus d'une session, la
 * commande s'arrête aussitôt, enfants compris (`find -exec`, `xargs`), et le reste de la ligne n'est pas
 * exécuté sur le shell d'en dessous (Ruling P7-R17). Le shell rattrape l'erreur au niveau de la ligne.
 */
export class ShellClosed extends Error {
  constructor() {
    super("Session fermée.");
    this.name = "ShellClosed";
  }
}

/**
 * Identité, machine ou dossier lus pendant une ligne hors de tout shell lié explicitement (Ruling
 * P7-R18) : une erreur du simulateur. Sessions strictes (tests) : levée jusqu'à l'appelant ; sinon la
 * ligne est refusée avec un message CyberLab (aucune commande ne prend l'identité d'un autre shell).
 */
export class UnboundShellError extends Error {
  constructor() {
    super("Commande exécutée sans shell lié.");
    this.name = "UnboundShellError";
  }
}
