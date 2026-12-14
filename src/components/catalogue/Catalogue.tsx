"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  applyFilters,
  CRITERIA,
  emptyFilters,
  facetCounts,
  hasFilters,
  parseFilters,
  sections,
  serializeFilters,
  type Criterion,
  type Filters,
} from "@/catalogue/filters";
import { Button } from "@/components/ui/Button";
import type { ThematiqueId } from "@/catalogue/thematiques";
import type { DashboardMission } from "@/server/progress";
import { FilterBar, type ToggleFilter } from "./FilterBar";
import { FilterSheet } from "./FilterSheet";
import { missionCount, valueLabel, type CriterionValue } from "./labels";
import { ResultList } from "./ResultList";
import { SearchBox } from "./SearchBox";
import { IN_PAGE_LINK, SectionList } from "./SectionList";

/** Délai entre la dernière frappe et l'écriture de la recherche dans l'adresse. */
export const TYPING_DELAY_MS = 200;

/**
 * Après un clic sur un lien, durée pendant laquelle la navigation est tenue pour en cours (l'écriture
 * différée de la recherche est suspendue) ; au-delà, elle est tenue pour abandonnée.
 */
export const NAVIGATION_GRACE_MS = 5000;

/**
 * Le clic va faire quitter la page par un lien du site, dans cet onglet (pas un nouvel onglet, pas un autre
 * site, pas un lien que la page traite sur place).
 */
function startsNavigation(e: MouseEvent): boolean {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement) || link.hasAttribute(IN_PAGE_LINK)) return false;
  if ((link.target !== "" && link.target !== "_self") || link.hasAttribute("download")) return false;
  return link.origin === window.location.origin;
}

type Props = {
  missions: DashboardMission[];
  /** Date de réussite de chaque mission terminée, déjà formatée par le serveur. */
  completedOn: Record<string, string>;
};

const noSubscription = () => () => {};

/** Clé de l'état d'historique : ancre de cette entrée déjà amenée à l'écran. */
const ANCHOR_HANDLED = "cyberlabAncreTraitee";

/** Identifiant visé par l'ancre de l'adresse ; `""` sans ancre ou si elle est mal formée (`#%zz`). */
function anchorId(): string {
  try {
    return decodeURIComponent(window.location.hash.slice(1));
  } catch {
    return "";
  }
}

/** Filtres de l'adresse actuelle (lue au moment de l'action, jamais en retard d'un rendu). */
const addressFilters = () => parseFilters(new URLSearchParams(window.location.search));

/**
 * Page Missions : recherche, filtres et résultats, filtrés dans le navigateur. L'état vit dans l'adresse
 * (`?q=…&thematique=…`) : Retour, rechargement et lien partagé le conservent.
 *
 * L'adresse est écrite avec l'API History, que Next intègre à son routeur (`useSearchParams` suit) : pas
 * d'aller-retour serveur ni de nouvelle instance de la page à chaque changement — les résultats sont
 * immédiats et le focus reste sur la case cochée. Pendant la frappe, l'entrée d'historique est remplacée
 * (~200 ms après la dernière touche) ; un changement de filtre en ajoute une (Retour le défait).
 *
 * Le champ de recherche a son propre état (les résultats suivent la frappe sans attendre l'adresse) ; il
 * reprend la valeur de l'adresse quand elle change sans lui (Retour et Avant, lien « Missions »).
 */
export function Catalogue({ missions, completedOn }: Props) {
  // Repère des tests de bout en bout : la page répond (React a pris la main sur le HTML du serveur).
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);
  const params = useSearchParams();
  const fromAddress = useMemo(() => parseFilters(new URLSearchParams(params.toString())), [params]);
  const [text, setText] = useState(fromAddress.q);
  // Recherche écrite (ou à écrire) dans l'adresse par ce composant.
  const [written, setWritten] = useState(fromAddress.q);
  // Recherche de l'adresse au rendu précédent : distingue un changement d'adresse d'un rendu en avance sur elle.
  const [seen, setSeen] = useState(fromAddress.q);
  if (fromAddress.q !== seen) {
    setSeen(fromAddress.q);
    if (fromAddress.q !== written) {
      setText(fromAddress.q);
      setWritten(fromAddress.q);
    }
  }

  /** Écrit `f` dans l'adresse : nouvelle entrée d'historique (`push`) ou remplacement de l'actuelle. */
  const commit = useCallback((f: Filters, mode: "push" | "replace") => {
    const query = serializeFilters(f);
    setWritten(parseFilters(new URLSearchParams(query)).q);
    const url = `${window.location.pathname}${query ? `?${query}` : ""}`;
    if (url === `${window.location.pathname}${window.location.search}`) return;
    if (mode === "push") window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  }, []);

  // Retour / Avant : le champ reprend la recherche de l'entrée retrouvée, lue directement dans l'adresse
  // (la valeur de `useSearchParams` peut sauter une étape quand l'entrée quittée venait d'être écrite).
  useEffect(() => {
    const onPopState = () => {
      const q = addressFilters().q;
      setText(q);
      setWritten(q);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Ancre de l'adresse (« Voir le parcours » de l'accueil, `/missions#parcours-…`) : Next fait défiler vers
  // elle à la navigation, mais les sections arrivent après (`<Suspense>`) — on l'amène à l'écran une fois
  // affichées. Une fois par entrée d'historique (marque dans son état) : réaffichée par Retour / Avant (Next la
  // garde masquée) ou rechargée, la page retrouve sa position de défilement sans nouveau saut ; un lien vers la
  // même ancre crée une nouvelle entrée et y ramène. Ni l'ordre des événements (`popstate`, rendu de Next) ni
  // le moteur n'entrent en jeu. L'état copié porte `__NA` : Next le laisse passer sans action de routeur.
  // État qui n'est pas un objet (pas celui de Next) : défilement sans marque, rien n'est écrit.
  useEffect(() => {
    const id = anchorId();
    if (id === "") return;
    const raw: unknown = window.history.state;
    const state = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    if (state?.[ANCHOR_HANDLED] === id) return;
    const target = document.getElementById(id);
    if (!target) return;
    target.scrollIntoView();
    if (state) window.history.replaceState({ ...state, [ANCHOR_HANDLED]: id }, "");
  }, []);

  // Navigation lancée par un lien (clic en phase de capture, avant le lien) : tant qu'elle attend le serveur,
  // la page reste affichée et le joueur peut encore taper. Levée par Retour / Avant, au bout de
  // `NAVIGATION_GRACE_MS`, ou quand la page est quittée (Next la garde masquée : ses effets sont détruits).
  // Navigation tenue pour abandonnée (délai écoulé, page toujours là) : la recherche en attente est écrite
  // aussitôt. Retour / Avant ne l'écrit pas : le champ reprend la recherche de l'entrée retrouvée.
  const navigating = useRef(false);
  const pendingWrite = useRef<(() => void) | null>(null);
  useEffect(() => {
    let expiry: number | undefined;
    const stop = () => {
      window.clearTimeout(expiry);
      navigating.current = false;
    };
    const abandoned = () => {
      stop();
      pendingWrite.current?.();
    };
    const onClick = (e: MouseEvent) => {
      if (!startsNavigation(e)) return;
      window.clearTimeout(expiry);
      navigating.current = true;
      expiry = window.setTimeout(abandoned, NAVIGATION_GRACE_MS);
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", stop);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", stop);
      stop();
    };
  }, []);

  // Recherche pas encore écrite : écrite ~200 ms après la dernière touche, ou tout de suite au premier clic
  // (phase de capture, avant le lien : `<Link>`, barre latérale, « Commencer »). Écrite plus tard, pendant
  // une navigation qui attend le serveur, elle l'annulerait (Next fond le `replaceState` dans son routeur) :
  // le minuteur ne fait rien tant qu'une navigation est en cours (écriture reprise si elle est abandonnée).
  useEffect(() => {
    if (text === written) return;
    const flush = () => commit({ ...addressFilters(), q: text }, "replace");
    const timer = window.setTimeout(() => {
      if (!navigating.current) flush();
    }, TYPING_DELAY_MS);
    pendingWrite.current = flush;
    document.addEventListener("click", flush, true);
    return () => {
      window.clearTimeout(timer);
      pendingWrite.current = null;
      document.removeEventListener("click", flush, true);
    };
  }, [text, written, commit]);

  const toggle: ToggleFilter = (c, v) => {
    const f = addressFilters();
    const values = f[c] as CriterionValue[];
    commit({ ...f, q: text, [c]: values.includes(v) ? values.filter((x) => x !== v) : [...values, v] }, "push");
  };

  // « Voir toutes les missions … » d'une section : le filtre de la thématique, comme la case cochée. Le lien
  // disparaît avec les sections : le focus va sur la pastille qui défait le filtre, une fois affichée.
  const chipToFocus = useRef<string | null>(null);
  const showThematique = (id: ThematiqueId) => {
    if (addressFilters().thematique.includes(id)) return;
    chipToFocus.current = `Retirer le filtre ${valueLabel("thematique", id)}`;
    toggle("thematique", id);
  };
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const label = chipToFocus.current;
    if (label === null) return;
    const chip = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-filtres-choisis] button") ?? []).find(
      (b) => b.getAttribute("aria-label") === label,
    );
    if (!chip) return;
    chipToFocus.current = null;
    chip.focus();
  }, [fromAddress]);

  const clear = () => {
    setText("");
    commit(emptyFilters(), "push");
  };

  const filters = useMemo<Filters>(() => ({ ...fromAddress, q: text }), [fromAddress, text]);
  const active = hasFilters(filters);
  const results = useMemo(() => (active ? applyFilters(missions, filters) : missions), [active, missions, filters]);
  const facets = useMemo(() => facetCounts(missions, filters), [missions, filters]);
  const grouped = useMemo(() => sections(missions), [missions]);
  const bar = useRef<HTMLDivElement>(null);
  const firstFilterButton = useCallback(() => bar.current?.querySelector<HTMLElement>("button") ?? null, []);
  const chosen = CRITERIA.flatMap((c) => (filters[c] as CriterionValue[]).map((v) => ({ c, v })));

  return (
    <div ref={root} data-hydrated={hydrated} className="mt-6">
      <div className="flex max-w-3xl items-center gap-2">
        <SearchBox value={text} onChange={setText} />
        <FilterSheet
          facets={facets}
          filters={filters}
          onToggle={toggle}
          onClear={clear}
          active={active}
          resultCount={results.length}
          fallbackFocus={firstFilterButton}
        />
      </div>
      <div className="mt-3">
        <FilterBar rootRef={bar} facets={facets} filters={filters} onToggle={toggle} />
      </div>
      {active ? (
        // Sans résultat, « Effacer les filtres » est proposé par le message (un seul bouton).
        <ActiveFilters chosen={chosen} onRemove={toggle} onClear={results.length > 0 ? clear : undefined} />
      ) : null}
      <p role="status" aria-live="polite" className="mt-4 text-sm text-brume">
        {active && results.length === 0 ? "Aucune mission" : missionCount(results.length)}
      </p>
      {!active ? (
        <SectionList sections={grouped} completedOn={completedOn} onShowThematique={showThematique} />
      ) : results.length > 0 ? (
        <ResultList missions={results} completedOn={completedOn} />
      ) : (
        <NoResult filters={filters} onClear={clear} />
      )}
    </div>
  );
}

/** Valeurs choisies, chacune retirable, et « Effacer les filtres » (tant qu'une recherche ou un filtre est actif). */
function ActiveFilters({
  chosen,
  onRemove,
  onClear,
}: {
  chosen: { c: Criterion; v: CriterionValue }[];
  onRemove: ToggleFilter;
  onClear?: () => void;
}) {
  // Rien à rappeler ni à effacer (recherche seule, sans résultat : le message a son bouton) : pas de rangée vide.
  if (chosen.length === 0 && !onClear) return null;
  return (
    <div data-filtres-choisis="" className="mt-3 flex flex-wrap items-center gap-2">
      {chosen.length > 0 ? (
        <ul aria-label="Filtres choisis" className="flex flex-wrap gap-2">
          {chosen.map(({ c, v }) => {
            const label = valueLabel(c, v);
            return (
              <li key={`${c}-${v}`}>
                <button
                  type="button"
                  aria-label={`Retirer le filtre ${label}`}
                  onClick={() => onRemove(c, v)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-sodium px-3 text-base text-papier transition-colors hover:bg-trait/20"
                >
                  {label}
                  <span aria-hidden="true" className="text-brume">
                    ×
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {onClear ? (
        <Button variant="ghost" onClick={onClear}>
          Effacer les filtres
        </Button>
      ) : null}
    </div>
  );
}

function NoResult({ filters, onClear }: { filters: Filters; onClear: () => void }) {
  const q = filters.q.trim();
  const criteria = CRITERIA.some((c) => filters[c].length > 0);
  return (
    <div className="mt-4 max-w-3xl rounded-panel border border-trait bg-ardoise p-6">
      <p className="text-base text-papier">
        Aucune mission ne correspond
        {q !== "" ? ` à « ${q} »` : ""}
        {criteria ? (q !== "" ? " avec ces filtres" : " à ces filtres") : ""}.
      </p>
      <p className="mt-1 text-base text-brume">
        {q !== "" ? "Vérifie l'orthographe ou essaie un autre mot" : "Retire un filtre"}, ou repars de toutes les missions.
      </p>
      <Button variant="secondary" onClick={onClear} className="mt-4">
        Effacer les filtres
      </Button>
    </div>
  );
}
