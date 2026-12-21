// Généré par backend/scripts/generate-types.sh : ne pas modifier.

/**
 * Partie telle que le serveur l'a calculée.
 */
export type SavedRunResponse = { done: number, total: number, captured: boolean, hintsUsed: number, 
/**
 * XP de la mission, toutes parties confondues.
 */
xpEarned: number, 
/**
 * Début retenu : s'il diffère du sien, le navigateur rejoue sa partie avec lui.
 */
startedAt: string, };
