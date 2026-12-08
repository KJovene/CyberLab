"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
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
  }, [t.lines]);

  // Restaure le curseur après une insertion par la KeyBar.
  useLayoutEffect(() => {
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
    <div className={`flex min-h-0 flex-col overflow-hidden rounded-panel bg-ardoise font-mono leading-[1.35] text-papier ${className}`}>
      <div
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-label="Sortie du terminal"
        onClick={focusInput}
        className="min-h-0 flex-1 overflow-y-auto p-3 text-sm"
      >
        {t.lines.map((l, i) => (
          <div key={i} className={`whitespace-pre-wrap break-words ${l.kind === "stderr" ? "text-alerte" : ""}`}>
            {l.kind === "prompt" && <span className="text-sodium">{l.prompt}</span>}
            {l.text || (l.kind === "prompt" ? "" : " ")}
          </div>
        ))}
      </div>
      {t.suggestions.length > 0 && (
        <div role="group" aria-label="Suggestions" className="flex flex-wrap gap-1 border-t border-trait/40 px-2 py-1">
          {t.suggestions.map((s) => (
            <button
              key={s}
              type="button"
              className="min-h-11 rounded-control border border-trait bg-encre px-3 text-sm text-papier touch-manipulation"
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
      <label className="flex items-center gap-2 border-t border-trait/40 px-3 py-2">
        <span className="shrink-0 text-sodium" aria-hidden="true">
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
          className="min-w-0 flex-1 bg-transparent font-mono text-base text-papier caret-sodium outline-none"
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
