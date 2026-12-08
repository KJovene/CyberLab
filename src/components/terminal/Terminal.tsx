"use client";

import { useEffect, useRef } from "react";
import type { MissionRun } from "@/engine/game/missionRun";
import { KeyBar } from "./KeyBar";
import { useTerminal } from "./useTerminal";

export function Terminal({ run, className = "" }: { run: MissionRun; className?: string }) {
  const t = useTerminal(run);
  const inputRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const caret = useRef<number | null>(null);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [t.lines, t.suggestions]);

  // Restaure le curseur après une insertion par la KeyBar.
  useEffect(() => {
    if (caret.current !== null && inputRef.current) {
      inputRef.current.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [t.input]);

  const insert = (text: string) => {
    const el = inputRef.current;
    const start = el?.selectionStart ?? t.input.length;
    const end = el?.selectionEnd ?? t.input.length;
    caret.current = start + text.length;
    t.setInput(t.input.slice(0, start) + text + t.input.slice(end));
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Le Entrée qui valide une composition IME (clavier mobile) ne doit pas envoyer la commande.
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      t.submit();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      t.historyUp();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      t.historyDown();
    } else if (e.key === "Tab") {
      e.preventDefault();
      t.completeInput();
    } else if (
      e.ctrlKey &&
      e.key.toLowerCase() === "c" &&
      e.currentTarget.selectionStart === e.currentTarget.selectionEnd // sinon : copie native
    ) {
      e.preventDefault();
      t.cancel();
    } else if (e.ctrlKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      t.clearScreen();
    }
  };

  const focusInput = () => {
    if (window.getSelection()?.toString()) return; // ne pas voler le focus pendant une sélection
    inputRef.current?.focus();
  };

  return (
    <div className={`flex min-h-0 flex-col overflow-hidden rounded bg-zinc-950 font-mono text-zinc-100 ${className}`}>
      <div
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-label="Sortie du terminal"
        onClick={focusInput}
        className="min-h-0 flex-1 overflow-y-auto p-3 text-sm"
      >
        {t.lines.map((l, i) => (
          <div key={i} className={`whitespace-pre-wrap break-words ${l.kind === "stderr" ? "text-red-400" : l.kind === "prompt" ? "text-emerald-400" : ""}`}>
            {l.text || " "}
          </div>
        ))}
      </div>
      {t.suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1 border-t border-zinc-800 px-2 py-1" aria-label="Suggestions">
          {t.suggestions.map((s) => (
            <button
              key={s}
              type="button"
              className="min-h-11 rounded border border-zinc-700 bg-zinc-800 px-3 text-sm text-zinc-100 touch-manipulation"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                t.applySuggestion(s);
                inputRef.current?.focus();
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}
      <label className="flex items-center gap-2 border-t border-zinc-800 px-3 py-2">
        <span className="shrink-0 text-emerald-400" aria-hidden="true">
          {t.prompt}
        </span>
        <input
          ref={inputRef}
          aria-label="Commande"
          value={t.input}
          onChange={(e) => t.setInput(e.target.value)}
          onKeyDown={onKeyDown}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="off"
          enterKeyHint="send"
          className="min-w-0 flex-1 bg-transparent font-mono text-base text-zinc-100 outline-none"
        />
      </label>
      <KeyBar
        inputRef={inputRef}
        onInsert={insert}
        onTab={t.completeInput}
        onUp={t.historyUp}
        onDown={t.historyDown}
        onCtrlC={t.cancel}
      />
    </div>
  );
}
