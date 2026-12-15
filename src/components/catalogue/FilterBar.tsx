"use client";

import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";
import { CRITERIA, type Criterion, type FacetCounts, type Filters } from "@/catalogue/filters";
import { ChevronDownIcon } from "@/components/shell/icons";
import { CRITERION_LABEL, missionCount, valueLabel, type CriterionValue } from "./labels";

export type ToggleFilter = (c: Criterion, v: CriterionValue) => void;

/** Largeur d'une liste déroulante (`w-72`), pour l'ouvrir vers la gauche près du bord droit. */
const MENU_WIDTH = 288;

/**
 * Cases à cocher des valeurs d'un critère, avec le nombre de missions de chacune (parmi celles qui passent la
 * recherche et les autres critères). Une valeur à 0 reste cochable, en retrait.
 */
export function FacetOptions({
  criterion,
  options,
  selected,
  onToggle,
}: {
  criterion: Criterion;
  options: FacetCounts[Criterion];
  selected: readonly CriterionValue[];
  onToggle: ToggleFilter;
}) {
  return (
    <ul className="grid gap-0.5">
      {options.map(({ value, count }) => {
        const checked = selected.includes(value);
        return (
          <li key={String(value)}>
            <label
              className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-control px-2 text-base transition-colors hover:bg-trait/20 ${
                count === 0 && !checked ? "text-brume" : "text-papier"
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onToggle(criterion, value)}
                className="size-5 shrink-0 cursor-pointer accent-sodium"
              />
              <span className="min-w-0 flex-1">{valueLabel(criterion, value)}</span>
              <span aria-hidden="true" className="font-mono text-sm text-brume">
                {count}
              </span>
              <span className="sr-only">{`(${missionCount(count)})`}</span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

/** Critères proposés : ceux qui ont au moins une valeur (présente dans une mission ou choisie). */
export const shownCriteria = (facets: FacetCounts) => CRITERIA.filter((c) => facets[c].length > 0);

type Props = {
  /** Racine de la barre (le panneau du téléphone y rend le focus quand l'écran s'élargit). */
  rootRef?: RefObject<HTMLDivElement | null>;
  facets: FacetCounts;
  filters: Filters;
  onToggle: ToggleFilter;
};

/**
 * Filtres de la tablette et de l'ordinateur : une liste déroulante à cases à cocher par critère, une seule
 * ouverte à la fois. Échap la referme (focus rendu à son bouton), comme un clic ou un focus ailleurs.
 */
export function FilterBar({ rootRef, facets, filters, onToggle }: Props) {
  const [open, setOpen] = useState<Criterion | null>(null);
  // Stable : les écouteurs de la liste ouverte ne sont pas réinscrits à chaque rendu. Fermer une liste ne
  // referme pas celle qui vient de s'ouvrir.
  const onOpenChange = useCallback(
    (c: Criterion, next: boolean) => setOpen((current) => (next ? c : current === c ? null : current)),
    [],
  );
  return (
    <div ref={rootRef} role="group" aria-label="Filtres" className="hidden flex-wrap items-center gap-2 md:flex">
      {shownCriteria(facets).map((c) => (
        <FilterMenu
          key={c}
          criterion={c}
          options={facets[c]}
          selected={filters[c]}
          onToggle={onToggle}
          open={open === c}
          onOpenChange={onOpenChange}
        />
      ))}
    </div>
  );
}

function FilterMenu({
  criterion,
  options,
  selected,
  onToggle,
  open,
  onOpenChange,
}: {
  criterion: Criterion;
  options: FacetCounts[Criterion];
  selected: readonly CriterionValue[];
  onToggle: ToggleFilter;
  open: boolean;
  onOpenChange: (c: Criterion, open: boolean) => void;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const [alignRight, setAlignRight] = useState(false);
  const label = CRITERION_LABEL[criterion];
  const n = selected.length;

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (e.target instanceof Node && !wrapper.current?.contains(e.target)) onOpenChange(criterion, false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onOpenChange(criterion, false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onOpenChange, criterion]);

  return (
    <div ref={wrapper} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={(e) => {
          // Près du bord droit, la liste s'ouvre vers la gauche (jamais de défilement horizontal).
          setAlignRight(e.currentTarget.getBoundingClientRect().left + MENU_WIDTH > window.innerWidth - 16);
          onOpenChange(criterion, !open);
        }}
        className={`inline-flex min-h-11 items-center gap-2 rounded-control border px-3 text-base text-papier transition-colors hover:border-brume hover:bg-trait/20 ${
          n > 0 ? "border-sodium" : "border-trait"
        }`}
      >
        {label}
        {n > 0 ? (
          <>
            <span aria-hidden="true" className="rounded-control bg-sodium px-1.5 text-sm font-bold text-encre">
              {n}
            </span>
            <span className="sr-only">{`, ${n} ${n > 1 ? "choisis" : "choisi"}`}</span>
          </>
        ) : null}
        <ChevronDownIcon className={`size-4 text-brume transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <div
          id={panelId}
          role="group"
          aria-label={label}
          className={`absolute top-full z-30 mt-1 max-h-80 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-panel border border-trait bg-ardoise p-1.5 shadow-lg ${
            alignRight ? "right-0" : "left-0"
          }`}
        >
          <FacetOptions criterion={criterion} options={options} selected={selected} onToggle={onToggle} />
        </div>
      ) : null}
    </div>
  );
}
