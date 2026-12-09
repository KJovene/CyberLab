"use client";

/** Indentation insérée par la touche Tab (4 espaces, comme l'éditeur). */
export const INDENT = "    ";

const KEYS: { label: string; aria: string; text: string }[] = [
  { label: "Tab", aria: "Indenter (4 espaces)", text: INDENT },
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

const btn =
  "min-h-11 min-w-11 flex-auto whitespace-nowrap rounded-control border border-trait bg-encre px-2 font-mono text-base text-papier active:bg-trait/40 select-none touch-manipulation";

/**
 * Symboles difficiles d'accès sur un clavier de téléphone (écran tactile seulement, `pointer: coarse`).
 * `pointerdown` + `preventDefault` : le focus — et le clavier virtuel — restent dans l'éditeur.
 */
export function SymbolBar({ onInsert }: { onInsert: (text: string) => void }) {
  return (
    <div
      role="toolbar"
      aria-label="Symboles de code"
      className="hidden shrink-0 flex-wrap gap-1 border-t border-trait/40 bg-ardoise p-1 coarse:flex"
    >
      {KEYS.map((k) => (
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
