// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { TagKind } from "./TagKind";

/**
 * Outil ou notion qu'une mission fait pratiquer. Une mission en cite de 1 à 8, choisis dans cette liste.
 */
export type Tag = { id: string, label: string, kind: TagKind, 
/**
 * Autres mots qui y mènent dans la recherche, en minuscules et sans accents.
 */
synonyms: Array<string>, };
