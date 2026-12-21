import { useSyncExternalStore } from "react";

/** Dispositions de l'ordinateur (et de la tablette en largeur) : points de rupture `lg`, `xl`, `2xl` de Tailwind. */
export type DesktopLayout = "lg" | "xl" | "2xl";

/** Du plus large au plus étroit (valeurs par défaut de Tailwind v4, en rem comme dans le CSS). */
const QUERIES: readonly [DesktopLayout, string][] = [
  ["2xl", "(min-width: 96rem)"],
  ["xl", "(min-width: 80rem)"],
  ["lg", "(min-width: 64rem)"],
];

const hasMatchMedia = () => typeof window.matchMedia === "function";

function snapshot(): DesktopLayout | null {
  if (!hasMatchMedia()) return null;
  return QUERIES.find(([, query]) => window.matchMedia(query).matches)?.[0] ?? null;
}

function subscribe(onChange: () => void): () => void {
  if (!hasMatchMedia()) return () => {};
  const lists = QUERIES.map(([, query]) => window.matchMedia(query));
  for (const list of lists) list.addEventListener("change", onChange);
  return () => {
    for (const list of lists) list.removeEventListener("change", onChange);
  };
}

/**
 * Disposition de l'écran au-dessus de `lg` (sections redimensionnables), `null` en dessous : onglets du
 * téléphone et de la tablette en hauteur.
 */
export function useDesktopLayout(): DesktopLayout | null {
  return useSyncExternalStore(subscribe, snapshot);
}
