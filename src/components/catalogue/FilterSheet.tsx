"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { FacetCounts, Filters } from "@/catalogue/filters";
import { CloseIcon, FilterIcon } from "@/components/shell/icons";
import { ICON_BUTTON } from "@/components/shell/navClasses";
import { Button } from "@/components/ui/Button";
import { FacetOptions, shownCriteria, type ToggleFilter } from "./FilterBar";
import { CRITERION_LABEL, missionCount } from "./labels";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Largeur de la barre de filtres (`md` de Tailwind) : le panneau n'y a plus lieu d'être. */
const WIDE_QUERY = "(min-width: 48rem)";

type Props = {
  facets: FacetCounts;
  filters: Filters;
  onToggle: ToggleFilter;
  onClear: () => void;
  /** Une recherche ou un critère est actif (« Effacer les filtres » proposé). */
  active: boolean;
  /** Nombre de missions affichées avec les filtres actuels. */
  resultCount: number;
  /** Reçoit le focus à la fermeture si le bouton « Filtres » n'est plus affiché (écran élargi). */
  fallbackFocus?: () => HTMLElement | null;
};

/**
 * Filtres du téléphone : le bouton « Filtres » (nombre de valeurs choisies) ouvre un panneau qui monte du
 * bas. Chaque case s'applique tout de suite ; « Voir N missions » referme le panneau.
 */
export function FilterSheet({ facets, filters, onToggle, onClear, active, resultCount, fallbackFocus }: Props) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const chosen = shownCriteria(facets).reduce((n, c) => n + filters[c].length, 0);
  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-control border px-3 text-base text-papier transition-colors hover:border-brume hover:bg-trait/20 md:hidden ${
          chosen > 0 ? "border-sodium" : "border-trait"
        }`}
      >
        <FilterIcon className="size-5 text-brume" />
        {chosen > 0 ? `Filtres · ${chosen}` : "Filtres"}
      </button>
      {open ? (
        <Sheet
          facets={facets}
          filters={filters}
          onToggle={onToggle}
          onClear={onClear}
          active={active}
          resultCount={resultCount}
          onClose={() => setOpen(false)}
          returnFocus={opener}
          fallbackFocus={fallbackFocus}
        />
      ) : null}
    </>
  );
}

/** Hauteur cachée en bas de l'écran par le clavier virtuel (0 sans clavier ni `visualViewport`). */
function subscribeViewport(onChange: () => void) {
  const vv = window.visualViewport;
  vv?.addEventListener("resize", onChange);
  vv?.addEventListener("scroll", onChange);
  return () => {
    vv?.removeEventListener("resize", onChange);
    vv?.removeEventListener("scroll", onChange);
  };
}
function keyboardInset() {
  const vv = window.visualViewport;
  return vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
}

/**
 * Panneau modal (même conduite que le tiroir de navigation) : focus dedans à l'ouverture (ce qui referme le
 * clavier du téléphone) et piégé, Échap, le fond, « Fermer » ou « Voir N missions » le referment, le focus
 * revient au bouton « Filtres ». La page derrière ne défile pas. Le pied (« Voir N missions ») reste
 * toujours visible : seule la liste défile, et le panneau se pose au-dessus du clavier s'il est ouvert.
 */
function Sheet({
  facets,
  filters,
  onToggle,
  onClear,
  active,
  resultCount,
  onClose,
  returnFocus,
  fallbackFocus,
}: Props & { onClose: () => void; returnFocus: RefObject<HTMLElement | null> }) {
  const panel = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const inset = useSyncExternalStore(subscribeViewport, keyboardInset, () => 0);

  useEffect(() => {
    const opener = returnFocus.current;
    closeButton.current?.focus();
    return () => {
      // Bouton « Filtres » masqué (écran passé en largeur tablette) : premier bouton de la barre de filtres.
      const shown = opener?.isConnected && (opener.checkVisibility?.() ?? true);
      (shown ? opener : fallbackFocus?.())?.focus();
    };
  }, [returnFocus, fallbackFocus]);

  useEffect(() => {
    const html = document.documentElement;
    const before = [html.style.overflow, document.body.style.overflow];
    html.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      [html.style.overflow, document.body.style.overflow] = before;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      const inside = current instanceof Node && panel.current.contains(current);
      if (!inside || (e.shiftKey && current === first) || (!e.shiftKey && current === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    // Passage en largeur tablette (rotation…) : la barre de filtres prend le relais.
    const wide = window.matchMedia?.(WIDE_QUERY);
    const onWide = (e: MediaQueryListEvent) => {
      if (e.matches) onClose();
    };
    wide?.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      wide?.removeEventListener("change", onWide);
    };
  }, [onClose]);

  return (
    <div className="md:hidden">
      <div data-testid="fond-des-filtres" aria-hidden="true" onClick={onClose} className="fixed inset-0 z-40 bg-(--voile)" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{ bottom: inset, maxHeight: `calc(85dvh - ${inset}px)` }}
        className="fixed inset-x-0 z-50 flex flex-col rounded-t-panel border-t border-trait bg-ardoise transition-transform duration-200 starting:translate-y-full motion-reduce:transition-none"
      >
        <div className="flex items-center justify-between gap-2 border-b border-trait py-1 pr-2 pl-4">
          <h2 id={titleId} className="text-lg font-bold text-papier">
            Filtres
          </h2>
          <button ref={closeButton} type="button" aria-label="Fermer les filtres" onClick={onClose} className={ICON_BUTTON}>
            <CloseIcon className="size-6" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-2">
          {shownCriteria(facets).map((c) => (
            <fieldset key={c} className="mt-4">
              <legend className="mb-1 text-base font-bold text-papier">{CRITERION_LABEL[c]}</legend>
              <FacetOptions criterion={c} options={facets[c]} selected={filters[c]} onToggle={onToggle} />
            </fieldset>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-trait px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {active ? (
            <Button
              variant="secondary"
              onClick={() => {
                onClear();
                // Le bouton disparaît : le focus reste dans le panneau.
                closeButton.current?.focus();
              }}
            >
              Effacer les filtres
            </Button>
          ) : null}
          <Button variant="primary" onClick={onClose} className="flex-1">
            {`Voir ${missionCount(resultCount)}`}
          </Button>
        </div>
      </div>
    </div>
  );
}
