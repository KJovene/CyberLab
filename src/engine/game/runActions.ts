import type { ExecOutput } from "../shell/session";

/**
 * Actions connues de cette version : seule entrée d'une partie, rejouée par le moteur.
 * Ajouter un type ici impose de compléter le schéma serveur (`src/server/progress.ts`)
 * et le `switch` de `MissionRun.restore` (vérifiés à la compilation).
 */
export type RunAction = { type: "cmd"; line: string } | { type: "hint" };
export type RunActionType = RunAction["type"];

/**
 * Élément d'une sauvegarde que cette version ne sait pas interpréter (type ajouté par une version
 * plus récente, champ inattendu) : conservé tel quel et réenregistré, sans effet au rejeu.
 */
export type ForeignAction = { readonly type: string; readonly [field: string]: unknown };

/** Élément du journal d'une partie, tel qu'il est sauvegardé. */
export type SavedAction = RunAction | ForeignAction;

/** Nombre maximal d'entrées gardées dans le transcript (au moins une ligne de terminal par entrée). */
export const MAX_TRANSCRIPT_ENTRIES = 2000;

/** Lecture de chaque type connu (un type ajouté à `RunAction` sans lecteur ne compile pas). */
const READERS: { [K in RunActionType]: (a: Record<string, unknown>) => Extract<RunAction, { type: K }> | null } = {
  cmd: (a) => (typeof a.line === "string" ? { type: "cmd", line: a.line } : null),
  hint: () => ({ type: "hint" }),
};

/** L'action si elle est connue et bien formée (sans contrôle de taille), sinon `null`. */
export function asRunAction(a: unknown): RunAction | null {
  if (typeof a !== "object" || a === null) return null;
  const { type } = a as { type?: unknown };
  if (typeof type !== "string" || !Object.hasOwn(READERS, type)) return null;
  return READERS[type as RunActionType](a as Record<string, unknown>);
}

export interface TranscriptEntry {
  prompt: string;
  line: string;
  output: ExecOutput;
}
