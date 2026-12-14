"use client";

import { useCallback, useState } from "react";
import type { Layout, LayoutChangedMeta } from "react-resizable-panels";

/**
 * Tailles des sections redimensionnables, mémorisées dans ce navigateur (`localStorage`), jamais sur le compte.
 * Une entrée par écran et par disposition : `atelier-lg` (sortie en bas), `atelier-xl` (sortie à droite),
 * `mission`. Une entrée contient les pourcentages de tous les panneaux de l'écran (identifiants uniques),
 * chaque groupe y lit et y écrit les siens.
 */
export type PanelLayoutId = "atelier-lg" | "atelier-xl" | "mission";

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

function readEntry(id: PanelLayoutId): Record<string, unknown> {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + id);
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? { ...(parsed as Record<string, unknown>) } : {};
  } catch {
    // JSON illisible, stockage indisponible (navigation privée, rendu serveur).
    return {};
  }
}

function writeEntry(id: PanelLayoutId, entry: Record<string, unknown>) {
  try {
    if (Object.keys(entry).length === 0) window.localStorage.removeItem(STORAGE_PREFIX + id);
    else window.localStorage.setItem(STORAGE_PREFIX + id, JSON.stringify(entry));
  } catch {
    // Quota dépassé, stockage refusé : les tailles ne sont simplement pas mémorisées.
  }
}

export function loadLayout(id: PanelLayoutId, panelIds: readonly string[]): Layout | undefined {
  return sanitizeLayout(readEntry(id), panelIds);
}

export function saveLayout(id: PanelLayoutId, layout: Layout, panelIds: readonly string[]) {
  const clean = sanitizeLayout(layout, panelIds);
  if (clean) writeEntry(id, { ...readEntry(id), ...clean });
}

export function forgetLayout(id: PanelLayoutId, panelIds: readonly string[]) {
  const entry = readEntry(id);
  for (const panel of panelIds) delete entry[panel];
  writeEntry(id, entry);
}

/**
 * Disposition mémorisée d'un groupe de panneaux (`defaultLayout` du `Group`), enregistrement des
 * changements faits par le joueur (`onLayoutChanged`), et `forget` pour le retour aux tailles par défaut.
 * Lue une fois, au montage : à n'utiliser que dans un composant rendu côté navigateur.
 * `panelIds` doit être stable (constante du module).
 */
export function useSavedLayout(id: PanelLayoutId, panelIds: readonly string[]) {
  const [defaultLayout] = useState(() => loadLayout(id, panelIds));
  const onLayoutChanged = useCallback(
    (layout: Layout, meta: LayoutChangedMeta) => {
      // Ni le montage, ni une fenêtre redimensionnée, ni la remise aux tailles par défaut : seulement le joueur.
      // La disposition demandée (avant les bornes de la taille actuelle) est celle qu'il a choisie.
      if (meta.isUserInteraction) saveLayout(id, meta.requestedLayout ?? layout, panelIds);
    },
    [id, panelIds],
  );
  const forget = useCallback(() => forgetLayout(id, panelIds), [id, panelIds]);
  return { defaultLayout, onLayoutChanged, forget };
}
