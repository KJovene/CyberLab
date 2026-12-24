// Généré par backend/scripts/generate-types.sh : ne pas modifier.

/**
 * Résultat d'une écriture demandée par le joueur.
 */
export type FileWriteOutcome = { ok: true, changed: boolean, } | { ok: false, message: string, };
