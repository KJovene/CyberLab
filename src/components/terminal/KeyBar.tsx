"use client";

import type { RefObject } from "react";

interface Props {
  inputRef: RefObject<HTMLInputElement | null>;
  onInsert: (text: string) => void;
  onTab: () => void;
  onUp: () => void;
  onDown: () => void;
  onCtrlC: () => void;
}

const btn =
  "min-h-11 min-w-11 flex-auto whitespace-nowrap rounded-control border border-trait bg-encre px-2 font-mono text-base text-papier transition-colors hover:bg-trait/20 active:bg-trait/40 select-none touch-manipulation";

export function KeyBar({ inputRef, onInsert, onTab, onUp, onDown, onCtrlC }: Props) {
  const press = (action: () => void) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (!e.isPrimary || e.button !== 0) return; // ignore doigts/boutons secondaires
      e.preventDefault(); // garde le focus (et le clavier) sur le champ
      action();
      inputRef.current?.focus();
    },
    // Accessibilité clavier / lecteurs d'écran : un "click" sans pointeur (detail 0).
    onClick: (e: React.MouseEvent) => {
      if (e.detail === 0) action();
    },
  });

  const keys: { label: string; aria: string; action: () => void }[] = [
    { label: "Tab", aria: "Tabulation (complétion)", action: onTab },
    { label: "↑", aria: "Historique précédent", action: onUp },
    { label: "↓", aria: "Historique suivant", action: onDown },
    { label: "Ctrl+C", aria: "Interrompre (Ctrl+C)", action: onCtrlC },
    { label: "|", aria: "Barre verticale (pipe)", action: () => onInsert("|") },
    { label: "-", aria: "Tiret", action: () => onInsert("-") },
    { label: "/", aria: "Barre oblique", action: () => onInsert("/") },
    { label: ">", aria: "Redirection (supérieur à)", action: () => onInsert(">") },
    { label: "~", aria: "Tilde", action: () => onInsert("~") },
  ];

  return (
    <div role="toolbar" aria-label="Touches du terminal" className="hidden flex-wrap gap-1 border-t border-trait/40 bg-ardoise p-1 coarse:flex">
      {keys.map((k) => (
        <button key={k.label} type="button" aria-label={k.aria} className={btn} {...press(k.action)}>
          {k.label}
        </button>
      ))}
    </div>
  );
}
