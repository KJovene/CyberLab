// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { ErrorCode } from "./ErrorCode";

/**
 * Toute réponse d'erreur.
 */
export type ErrorResponse = { 
/**
 * Message à montrer au joueur.
 */
error: string, 
/**
 * Donné quand l'interface doit réagir autrement qu'en montrant le message.
 */
code?: ErrorCode, };
