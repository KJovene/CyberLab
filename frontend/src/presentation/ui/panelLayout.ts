import { useCallback, useState } from "react";
import type { Layout, LayoutChangedMeta } from "react-resizable-panels";
import type { PreferenceStore } from "@/application/ports/PreferenceStore";
import { useServices } from "../services";

/**
 * Tailles des sections redimensionnables, gardées par ce navigateur, jamais sur le compte. Une entrée par écran,
 * avec le pourcentage de chaque panneau.
 */
export type PanelLayoutId = "mission";

export const STORAGE_PREFIX = "cyberlab:panneaux:";

/** Une zone enregistrée sous 1 % est le signe d'une valeur corrompue : jamais de zone à 0. */
const MIN_SHARE = 1;
/** Arrondis de la bibliothèque : le total peut s'écarter un peu de 100. */
const SUM_TOLERANCE = 1;

/**
 * Disposition `{ panneau: pourcentage }` des panneaux `panelIds`, ou `undefined` si la valeur est absurde
 * (pas un objet, panneau manquant, nombre invalide ou minuscule, total loin de 100) : les tailles par
 * défaut s'appliquent alors. Les bornes de chaque panneau (minimums) sont ensuite appliquées par la
 * bibliothèque à la taille réelle de l'écran.
 */
export function sanitizeLayout(value: unknown, panelIds: readonly string[]): Layout | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const sizes = panelIds.map((id) => record[id]);
  const valid = (s: unknown): s is number => typeof s === "number" && Number.isFinite(s) && s >= MIN_SHARE && s <= 100;
  if (panelIds.length === 0 || !sizes.every(valid)) return undefined;
  const numbers = sizes as number[];
  const total = numbers.reduce((a, b) => a + b, 0);
  if (Math.abs(total - 100) > SUM_TOLERANCE) return undefined;
  // Total juste : valeurs gardées telles quelles ; sinon ramenées à 100.
  const scale = total === 100 ? 1 : 100 / total;
  return Object.fromEntries(panelIds.map((id, i) => [id, numbers[i] * scale]));
}

export function loadLayout(store: PreferenceStore, id: PanelLayoutId, panelIds: readonly string[]): Layout | undefined {
  try {
    return sanitizeLayout(JSON.parse(store.read(STORAGE_PREFIX + id) ?? "null"), panelIds);
  } catch {
    // JSON illisible : tailles par défaut.
    return undefined;
  }
}

export function saveLayout(store: PreferenceStore, id: PanelLayoutId, layout: Layout, panelIds: readonly string[]): void {
  const clean = sanitizeLayout(layout, panelIds);
  if (clean) store.write(STORAGE_PREFIX + id, JSON.stringify(clean));
}

/**
 * Disposition mémorisée d'un groupe de panneaux (`defaultLayout` du `Group`), enregistrement des
 * changements faits par le joueur (`onLayoutChanged`), et `forget` pour le retour aux tailles par défaut.
 * Lue une fois, au montage. `panelIds` doit être stable (constante du module).
 */
export function useSavedLayout(id: PanelLayoutId, panelIds: readonly string[]) {
  const { preferences } = useServices();
  const [defaultLayout] = useState(() => loadLayout(preferences, id, panelIds));
  const onLayoutChanged = useCallback(
    (layout: Layout, meta: LayoutChangedMeta) => {
      // Ni le montage, ni une fenêtre redimensionnée, ni la remise aux tailles par défaut : seulement le joueur.
      // La disposition demandée (avant les bornes de la taille actuelle) est celle qu'il a choisie.
      if (meta.isUserInteraction) saveLayout(preferences, id, meta.requestedLayout ?? layout, panelIds);
    },
    [preferences, id, panelIds],
  );
  const forget = useCallback(() => preferences.remove(STORAGE_PREFIX + id), [preferences, id]);
  return { defaultLayout, onLayoutChanged, forget };
}
