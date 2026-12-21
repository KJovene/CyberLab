// Généré par backend/scripts/generate-types.sh : ne pas modifier.

/**
 * Objectif et son avancement.
 */
export type ObjectiveState = { id: string, label: string, guide?: string, done: boolean, 
/**
 * Premier objectif qui n'est pas fait : celui que les indices concernent.
 */
current: boolean, };
