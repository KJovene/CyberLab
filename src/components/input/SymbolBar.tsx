"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { EditorLanguage } from "@/components/atelier/codemirror";
import { barTransform, keyboardPlacement, setKeyboardBand, type KeyboardPlacement } from "./keyboard";

/** Indentation insérée par la touche Tab (4 espaces, comme l'éditeur). */
export const INDENT = "    ";

/**
 * Touche de la barre : insère `text` (par `onInsert`), ou déclenche `action` (touches du terminal :
 * complétion, historique, Ctrl+C). Les libellés d'une même barre sont uniques.
 */
export type SymbolKey = { label: string; aria: string } & ({ text: string } | { action: () => void });

const TAB: SymbolKey = { label: "Tab", aria: "Indenter (4 espaces)", text: INDENT };

/** Symboles du shell, partagés par les scripts bash de l'éditeur et la saisie du terminal. */
const PIPE: SymbolKey = { label: "|", aria: "Barre verticale (tube)", text: "|" };
const DOLLAR: SymbolKey = { label: "$", aria: "Dollar (variable)", text: "$" };
const REDIRECT: SymbolKey = { label: ">", aria: "Chevron fermant (redirection)", text: ">" };
const AMPERSAND: SymbolKey = { label: "&", aria: "Esperluette", text: "&" };
const SEMICOLON: SymbolKey = { label: ";", aria: "Point-virgule", text: ";" };
const DOUBLE_QUOTE: SymbolKey = { label: '"', aria: "Guillemet", text: '"' };
const SINGLE_QUOTE: SymbolKey = { label: "'", aria: "Apostrophe", text: "'" };
const DASH: SymbolKey = { label: "-", aria: "Tiret (option)", text: "-" };
const TILDE: SymbolKey = { label: "~", aria: "Tilde (dossier personnel)", text: "~" };
const SLASH: SymbolKey = { label: "/", aria: "Barre oblique", text: "/" };

/**
 * Symboles du shell pour la ligne de commande du terminal : tubes, variables, redirections, listes,
 * dossier personnel, chemins, options, guillemets (sans `#` : un commentaire ne sert à rien sur une ligne tapée).
 */
export const SHELL_SYMBOLS: readonly SymbolKey[] = [PIPE, DOLLAR, REDIRECT, AMPERSAND, SEMICOLON, TILDE, SLASH, DASH, DOUBLE_QUOTE, SINGLE_QUOTE];

/** Python et JavaScript. */
const CODE_KEYS: SymbolKey[] = [
  TAB,
  { label: "(", aria: "Parenthèse ouvrante", text: "(" },
  { label: ")", aria: "Parenthèse fermante", text: ")" },
  { label: "[", aria: "Crochet ouvrant", text: "[" },
  { label: "]", aria: "Crochet fermant", text: "]" },
  { label: "{", aria: "Accolade ouvrante", text: "{" },
  { label: "}", aria: "Accolade fermante", text: "}" },
  { label: ":", aria: "Deux-points", text: ":" },
  { label: "=", aria: "Égal", text: "=" },
  { label: "'", aria: "Apostrophe", text: "'" },
  { label: '"', aria: "Guillemet", text: '"' },
  { label: "#", aria: "Dièse (commentaire)", text: "#" },
  { label: "_", aria: "Tiret bas", text: "_" },
];

/** Pages HTML : balises, attributs et commentaires (`<!--`). */
const HTML_KEYS: SymbolKey[] = [
  TAB,
  { label: "<", aria: "Chevron ouvrant", text: "<" },
  { label: ">", aria: "Chevron fermant", text: ">" },
  { label: "/", aria: "Barre oblique", text: "/" },
  { label: "=", aria: "Égal", text: "=" },
  { label: '"', aria: "Guillemet", text: '"' },
  { label: "!", aria: "Point d'exclamation", text: "!" },
];

/**
 * Fichiers de configuration (ini) et texte : comptes `utilisateur:mot de passe`, réglages, commentaires,
 * chemins, balises Apache (`<Directory>`), options (`-Indexes`) (P6-R4).
 */
const CONF_KEYS: SymbolKey[] = [
  TAB,
  { label: ":", aria: "Deux-points", text: ":" },
  { label: "=", aria: "Égal", text: "=" },
  { label: "#", aria: "Dièse (commentaire)", text: "#" },
  { label: "/", aria: "Barre oblique", text: "/" },
  { label: "<", aria: "Chevron ouvrant", text: "<" },
  { label: ">", aria: "Chevron fermant", text: ">" },
  { label: "-", aria: "Tiret", text: "-" },
  { label: "!", aria: "Point d'exclamation", text: "!" },
];

/** Scripts bash : tubes, variables, redirections, listes, guillemets, commentaires, options, chemins. */
const BASH_KEYS: SymbolKey[] = [
  TAB,
  PIPE,
  DOLLAR,
  REDIRECT,
  AMPERSAND,
  SEMICOLON,
  DOUBLE_QUOTE,
  SINGLE_QUOTE,
  { label: "#", aria: "Dièse (commentaire)", text: "#" },
  DASH,
  TILDE,
  SLASH,
];

const KEYS: Record<EditorLanguage, readonly SymbolKey[]> = { python: CODE_KEYS, js: CODE_KEYS, bash: BASH_KEYS, html: HTML_KEYS, ini: CONF_KEYS, text: CONF_KEYS };

const KEY =
  "min-h-11 min-w-11 flex-auto whitespace-nowrap rounded-control border border-trait bg-encre px-2 font-mono text-base text-papier select-none touch-manipulation hover:border-brume hover:bg-trait/25 active:bg-trait/40 data-[pressed=true]:bg-trait/40";

/** À sa place, sous l'éditeur : visible seulement sur écran tactile. */
const IN_FLOW = "hidden flex-wrap gap-1 border-t border-trait/40 bg-ardoise p-1 coarse:flex";
/**
 * Au-dessus du clavier virtuel : fixée en haut à gauche, déplacée par `transform` (voir `barTransform`).
 * Toute la largeur de l'écran : en paysage, les touches s'écartent de l'encoche et des bords arrondis
 * (zones sûres gauche et droite). Pas de zone sûre basse : la barre est posée sur le clavier, qui couvre
 * déjà l'indicateur d'accueil — iOS garde `safe-area-inset-bottom` (34 px) clavier ouvert, ce qui
 * creuserait un vide entre les touches et le clavier.
 */
const FLOATING =
  "fixed left-0 top-0 z-50 flex flex-wrap gap-1 border-t border-trait bg-ardoise p-1 pl-[max(0.25rem,env(safe-area-inset-left))] pr-[max(0.25rem,env(safe-area-inset-right))]";

/** Après un toucher (doigt, stylet), un `click` qui arriverait encore dans ce délai est le même appui. */
const TAP_CLICK_WINDOW = 500;

const COARSE = "(pointer: coarse)";

/**
 * Champ servi par la barre, dont le focus la fait flotter au-dessus du clavier : un éditeur CodeMirror du
 * panneau de la barre (`"panel-editor"`), ou un champ donné (saisie du terminal).
 */
export type SymbolBarTarget = "panel-editor" | RefObject<HTMLElement | null>;

/** Le focus est-il dans le champ servi par la barre (`container` : le panneau de la barre) ? */
function targetFocused(target: SymbolBarTarget, container: Element | null | undefined): boolean {
  const active = document.activeElement;
  if (!active) return false;
  if (target === "panel-editor") return !!container && active.classList.contains("cm-content") && container.contains(active);
  return target.current !== null && active === target.current;
}

const nextFrame = (fn: () => void) =>
  typeof requestAnimationFrame === "function" ? requestAnimationFrame(fn) : (setTimeout(fn, 16) as unknown as number);
const cancelFrame = (id: number) => (typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(id) : clearTimeout(id));

/**
 * Symboles difficiles d'accès sur un clavier de téléphone (écran tactile seulement, `pointer: coarse`),
 * selon le langage du fichier ouvert (Python par défaut), ou jeu de touches fourni (`keys` : terminal).
 *
 * Le clavier virtuel reste ouvert : l'insertion se fait au `pointerdown`, et `pointerdown`, `mousedown`
 * et `touchstart` sont annulés sur toute la barre — WebKit (iOS) déplace le focus sur les événements de
 * souris simulés et le `click` qui suivent un toucher ; annuler `touchstart` les supprime. Les touches ne
 * prennent donc jamais le focus au doigt ni à la souris, mais restent des boutons : au clavier, un seul
 * arrêt de tabulation (barre d'outils ARIA, flèches, Début, Fin) ; un lecteur d'écran les active par un
 * `click` simple, qui insère aussi.
 *
 * Quand le clavier virtuel est ouvert et que le focus est dans le champ servi (l'éditeur du même panneau,
 * ou `focusTarget`), la barre est rendue dans `body`, fixée juste au-dessus du clavier (`visualViewport`),
 * et publie la bande visible pour que le champ reste au-dessus d'elle (ligne du curseur de l'éditeur,
 * ligne de saisie du terminal) ; sa place habituelle garde sa hauteur.
 */
export function SymbolBar({
  onInsert,
  language = "python",
  keys: ownKeys,
  label = "Symboles de code",
  focusTarget = "panel-editor",
}: {
  onInsert: (text: string) => void;
  language?: EditorLanguage;
  /** Jeu de touches propre (terminal) : remplace celui du langage. */
  keys?: readonly SymbolKey[];
  /** Nom de la barre d'outils. */
  label?: string;
  /** Champ dont le focus fait flotter la barre au-dessus du clavier ; par défaut, un éditeur du même panneau. */
  focusTarget?: SymbolBarTarget;
}) {
  const keys = ownKeys ?? KEYS[language];
  const anchor = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  const placement = useRef<KeyboardPlacement | null>(null);
  const [owner] = useState(() => ({}));
  const [floating, setFloating] = useState(false);
  const [placeholder, setPlaceholder] = useState(0);
  const [focusIndex, setFocusIndex] = useState(0);
  const [pressed, setPressed] = useState<string | null>(null);
  // Appui déjà traité au pointerdown : le `click` qui le suit (souris) n'insère pas une deuxième fois.
  const handled = useRef(false);
  // Dernier toucher (doigt, stylet) : certains navigateurs envoient un `click` plus tard, après pointerup.
  const touchedAt = useRef(Number.NEGATIVE_INFINITY);
  const current = Math.min(focusIndex, keys.length - 1);

  /** Pose la barre flottante sur le bas de la zone visible et publie la bande laissée à l'éditeur. */
  const applyPlacement = useCallback(() => {
    const el = bar.current;
    const p = placement.current;
    if (!el || !p || !el.classList.contains("fixed")) return;
    el.style.transform = barTransform(p);
    el.style.width = `${p.width}px`;
    setKeyboardBand(owner, { visibleTop: p.visibleTop, barTop: p.bottom - el.offsetHeight });
  }, [owner]);

  useEffect(() => {
    const viewport = window.visualViewport;
    const coarse = typeof window.matchMedia === "function" ? window.matchMedia(COARSE) : null;
    let frame = 0;
    const place = () => {
      const container = anchor.current?.parentElement;
      const p =
        coarse?.matches && targetFocused(focusTarget, container)
          ? keyboardPlacement(window.visualViewport, document.documentElement.clientHeight)
          : null;
      const wasFloating = placement.current !== null;
      placement.current = p;
      if (p && !wasFloating) {
        // Sa place habituelle garde sa hauteur : l'éditeur ne change pas de taille.
        setPlaceholder(anchor.current?.offsetHeight ?? 0);
        setFloating(true);
      } else if (p) applyPlacement();
      else if (wasFloating) {
        setFloating(false);
        setKeyboardBand(owner, null);
      }
    };
    // Le focus passe d'un élément à l'autre (focusout puis focusin) : on attend qu'il soit posé.
    const placeSoon = () => {
      cancelFrame(frame);
      frame = nextFrame(place);
    };
    place();
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    window.addEventListener("resize", place);
    document.addEventListener("focusin", placeSoon);
    document.addEventListener("focusout", placeSoon);
    coarse?.addEventListener("change", place);
    return () => {
      cancelFrame(frame);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      document.removeEventListener("focusin", placeSoon);
      document.removeEventListener("focusout", placeSoon);
      coarse?.removeEventListener("change", place);
      placement.current = null;
      setKeyboardBand(owner, null);
    };
  }, [owner, applyPlacement, focusTarget]);

  /**
   * Barre montée (à sa place ou au-dessus du clavier) : écouteurs natifs non passifs. Flottante, sa hauteur
   * est suivie : quand son jeu de touches change (terminal : invite de mot de passe, retour au shell), la
   * bande publiée suit, sinon le champ servi resterait sous la barre ou trop loin d'elle.
   */
  const attach = useCallback(
    (el: HTMLDivElement | null) => {
      bar.current = el;
      if (!el) return;
      // React rend `touchstart` passif : seul un écouteur natif peut l'annuler.
      const keepFocus = (e: Event) => e.preventDefault();
      el.addEventListener("touchstart", keepFocus, { passive: false });
      el.addEventListener("mousedown", keepFocus);
      const resized = floating && typeof ResizeObserver === "function" ? new ResizeObserver(() => applyPlacement()) : null;
      resized?.observe(el);
      applyPlacement();
      return () => {
        resized?.disconnect();
        el.removeEventListener("touchstart", keepFocus);
        el.removeEventListener("mousedown", keepFocus);
        if (bar.current === el) bar.current = null;
      };
    },
    [applyPlacement, floating],
  );

  const press = (k: SymbolKey) => ("action" in k ? k.action() : onInsert(k.text));

  const moveFocus = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = keys.length - 1;
    const to =
      e.key === "ArrowRight" ? (current === last ? 0 : current + 1)
      : e.key === "ArrowLeft" ? (current === 0 ? last : current - 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (to === null) return;
    e.preventDefault();
    setFocusIndex(to);
    bar.current?.querySelectorAll("button")[to]?.focus();
  };

  const toolbar = (
    <div
      ref={attach}
      role="toolbar"
      aria-label={label}
      className={floating ? FLOATING : IN_FLOW}
      onKeyDown={moveFocus}
    >
      {keys.map((k, i) => (
        <button
          key={k.label}
          type="button"
          aria-label={k.aria}
          tabIndex={i === current ? 0 : -1}
          data-pressed={pressed === k.label}
          className={KEY}
          onFocus={() => setFocusIndex(i)}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return; // ignore doigts/boutons secondaires
            e.preventDefault();
            handled.current = true;
            if (e.pointerType === "touch" || e.pointerType === "pen") touchedAt.current = Date.now();
            setPressed(k.label);
            press(k);
          }}
          onPointerUp={() => {
            setPressed(null);
            // Le `click` éventuel (souris) arrive dans la même tâche que `pointerup`.
            setTimeout(() => (handled.current = false));
          }}
          onPointerCancel={() => {
            setPressed(null);
            handled.current = false;
          }}
          // Clavier, lecteur d'écran : un `click` sans pointerdown (ni toucher juste avant).
          onClick={() => {
            if (handled.current) {
              handled.current = false;
              return;
            }
            if (Date.now() - touchedAt.current < TAP_CLICK_WINDOW) return;
            press(k);
          }}
        >
          {k.label}
        </button>
      ))}
    </div>
  );

  return (
    <div ref={anchor} className="shrink-0" style={floating ? { height: placeholder } : undefined}>
      {floating ? createPortal(toolbar, document.body) : toolbar}
    </div>
  );
}
