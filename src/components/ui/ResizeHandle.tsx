"use client";

import { Separator } from "react-resizable-panels";

/** Orientation du groupe : `horizontal`, panneaux côte à côte (barre verticale) ; `vertical`, panneaux empilés. */
export type HandleOrientation = "horizontal" | "vertical";

/**
 * Classes de la poignée. Survol et focus visibles, comme tous les éléments interactifs, en jetons du thème :
 * `hover:` / `focus-visible:` du navigateur, et les états `data-separator` de la bibliothèque (pointeur
 * dans la zone de saisie élargie autour de la barre, glissement en cours, focus clavier).
 */
export function resizeHandleClasses(orientation: HandleOrientation): string {
  const size = orientation === "horizontal" ? "w-2 cursor-col-resize" : "h-2 cursor-row-resize";
  return `group/poignee relative flex shrink-0 items-center justify-center bg-transparent transition-colors hover:bg-trait/30 focus-visible:bg-sodium/20 focus-visible:outline-offset-[-2px] data-[separator=hover]:bg-trait/30 data-[separator=focus]:bg-sodium/20 data-[separator=active]:bg-sodium/20 ${size}`;
}

/** Ligne de séparation (couleur des bordures : contraste ≥ 3:1 dans tous les thèmes, clairs compris). */
function lineClasses(orientation: HandleOrientation): string {
  return orientation === "horizontal"
    ? "pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-trait"
    : "pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-trait";
}

/** Pastille de prise, au milieu de la barre : plus claire au survol, couleur d'accent au focus et pendant le glissement. */
function gripClasses(orientation: HandleOrientation): string {
  const size = orientation === "horizontal" ? "h-10 w-1" : "h-1 w-10";
  return `pointer-events-none relative rounded-full bg-trait transition-colors group-hover/poignee:bg-brume group-focus-visible/poignee:bg-sodium group-data-[separator=hover]/poignee:bg-brume group-data-[separator=focus]/poignee:bg-sodium group-data-[separator=active]/poignee:bg-sodium ${size}`;
}

type Props = {
  /** Nom accessible, en français (« Redimensionner … »). */
  label: string;
  orientation: HandleOrientation;
  /** Double-clic : tailles par défaut du groupe (et oubli des tailles mémorisées). */
  onReset: () => void;
};

/**
 * Poignée entre deux sections redimensionnables (`react-resizable-panels`) : rôle `separator`, glisser à la
 * souris ou au doigt, flèches du clavier quand elle a le focus, double-clic pour revenir aux tailles par défaut.
 * À placer directement dans un `Group`, entre deux `Panel`.
 */
export function ResizeHandle({ label, orientation, onReset }: Props) {
  return (
    <Separator
      aria-label={label}
      title={`${label} — double-clic : taille par défaut`}
      // Le double-clic de la bibliothèque ne remet qu'un panneau à sa taille et laisse la taille mémorisée :
      // remplacé par `onReset`, qui remet le groupe et oublie la taille enregistrée.
      disableDoubleClick
      onDoubleClick={onReset}
      className={resizeHandleClasses(orientation)}
    >
      <span aria-hidden="true" className={lineClasses(orientation)} />
      <span aria-hidden="true" className={gripClasses(orientation)} />
    </Separator>
  );
}
