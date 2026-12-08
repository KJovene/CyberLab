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
  "min-h-11 min-w-11 flex-auto whitespace-nowrap rounded border border-zinc-700 bg-zinc-800 px-2 font-mono text-base text-zinc-100 active:bg-zinc-600 select-none touch-manipulation";

export function KeyBar({ inputRef, onInsert, onTab, onUp, onDown, onCtrlC }: Props) {
  const press = (action: () => void) => ({
    onPointerDown: (e: React.PointerEvent) => {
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
    <div role="toolbar" aria-label="Touches du terminal" className="flex flex-wrap gap-1 border-t border-zinc-800 bg-zinc-900 p-1 md:hidden">
      {keys.map((k) => (
        <button key={k.label} type="button" aria-label={k.aria} className={btn} {...press(k.action)}>
          {k.label}
        </button>
      ))}
    </div>
  );
}
