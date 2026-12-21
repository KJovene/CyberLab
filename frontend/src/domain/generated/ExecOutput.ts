// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { OutputChunk } from "./OutputChunk";

/**
 * Résultat d'une ligne tapée au terminal.
 */
export type ExecOutput = { stdout: string, stderr: string, exitCode: number, 
/**
 * L'écran est effacé avant d'afficher la sortie.
 */
clear: boolean, 
/**
 * La saisie suivante est un mot de passe.
 */
masked?: boolean, 
/**
 * La même sortie, dans l'ordre d'affichage ; absente si aucune commande n'a été lancée.
 */
chunks?: Array<OutputChunk>, };
