"use client";

import type { EditorLanguage } from "./codemirror";

/** Indentation insérée par la touche Tab (4 espaces, comme l'éditeur). */
export const INDENT = "    ";

type Key = { label: string; aria: string; text: string };

const TAB: Key = { label: "Tab", aria: "Indenter (4 espaces)", text: INDENT };

/** Python et JavaScript. */
const CODE_KEYS: Key[] = [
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
const HTML_KEYS: Key[] = [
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
const CONF_KEYS: Key[] = [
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

const KEYS: Record<EditorLanguage, Key[]> = { python: CODE_KEYS, js: CODE_KEYS, html: HTML_KEYS, ini: CONF_KEYS, text: CONF_KEYS };

const btn =
  "min-h-11 min-w-11 flex-auto whitespace-nowrap rounded-control border border-trait bg-encre px-2 font-mono text-base text-papier active:bg-trait/40 select-none touch-manipulation";

/**
 * Symboles difficiles d'accès sur un clavier de téléphone (écran tactile seulement, `pointer: coarse`),
 * selon le langage du fichier ouvert (Python par défaut).
 * `pointerdown` + `preventDefault` : le focus — et le clavier virtuel — restent dans l'éditeur.
 */
export function SymbolBar({ onInsert, language = "python" }: { onInsert: (text: string) => void; language?: EditorLanguage }) {
  return (
    <div
      role="toolbar"
      aria-label="Symboles de code"
      className="hidden shrink-0 flex-wrap gap-1 border-t border-trait/40 bg-ardoise p-1 coarse:flex"
    >
      {KEYS[language].map((k) => (
        <button
          key={k.label}
          type="button"
          aria-label={k.aria}
          className={btn}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return; // ignore doigts/boutons secondaires
            e.preventDefault();
            onInsert(k.text);
          }}
          // Clavier / lecteur d'écran : un « click » sans pointeur (detail 0).
          onClick={(e) => {
            if (e.detail === 0) onInsert(k.text);
          }}
        >
          {k.label}
        </button>
      ))}
    </div>
  );
}
