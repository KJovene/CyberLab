"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { keyboardBand, subscribeKeyboardBand } from "@/components/input/keyboard";
import { SHELL_SYMBOLS, SymbolBar, type SymbolKey } from "@/components/input/SymbolBar";
import type { MissionRun } from "@/engine/game/missionRun";
import { MAX_COMMAND_LENGTH } from "@/lib/limits";
import { useTerminal, type TerminalApi } from "./useTerminal";

/** Puces de complétion affichées au plus : au-delà, la liste se gèle (dossiers de milliers de fichiers). */
export const MAX_CHIPS = 50;

export function Terminal({ run, className = "" }: { run: MissionRun; className?: string }) {
  return <TerminalView t={useTerminal(run)} className={className} />;
}

/**
 * Affichage du terminal pour un état `useTerminal` fourni (l'écran de mission le partage avec les scripts).
 * Pendant un script, le champ est en lecture seule (sauf réponse à un input()) et `busyLabel` s'y affiche.
 */
export function TerminalView({
  t,
  className = "",
  busyLabel = "",
  inputRef: input,
}: {
  t: TerminalApi;
  className?: string;
  busyLabel?: string;
  /** Champ de saisie, pour que l'écran de mission puisse lui donner le focus. */
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const ownInput = useRef<HTMLInputElement>(null);
  const inputRef = input ?? ownInput;
  const logRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLLabelElement>(null);
  const caret = useRef<number | null>(null);

  // Suit le bas du journal : à chaque nouvelle ligne, et quand la zone se redimensionne
  // (ex. les suggestions apparaissent) — seulement si l'utilisateur y était déjà.
  const atBottom = useRef(true);
  /**
   * Position où le journal vient d'être recollé en bas. L'événement `scroll` de ce recollage est livré
   * plus tard, parfois après un nouveau rétrécissement pas encore traité (les suggestions apparaissent
   * en deux temps) : mesuré alors, le journal semblerait décollé. Ce défilement-là n'est pas celui du joueur.
   */
  const stuckAt = useRef<number | null>(null);
  const stick = (el: HTMLDivElement) => {
    el.scrollTop = el.scrollHeight;
    stuckAt.current = el.scrollTop;
    atBottom.current = true;
  };
  const onLogScroll = () => {
    const el = logRef.current;
    if (!el) return;
    if (stuckAt.current !== null && Math.abs(el.scrollTop - stuckAt.current) < 1) return;
    stuckAt.current = null;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 4;
  };
  useEffect(() => {
    if (logRef.current) stick(logRef.current);
  }, [t.lines]);
  useEffect(() => {
    const el = logRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) stick(el);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /**
   * Clavier virtuel ouvert, champ focalisé : la barre de touches flotte sur le clavier (`SymbolBar`), là où
   * le navigateur a amené la ligne de saisie. Celle-ci remonte juste au-dessus de la barre (marge basse ;
   * le journal rétrécit et reste collé en bas) : ni la page ni le journal ne défilent pour cela.
   */
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    let lift = 0;
    const sync = () => {
      const band = keyboardBand();
      const focused = !!inputRef.current && document.activeElement === inputRef.current;
      const natural = row.getBoundingClientRect().bottom + lift;
      const next = band && focused ? Math.max(0, Math.ceil(natural - band.barTop)) : 0;
      if (next === lift) return;
      lift = next;
      row.style.marginBottom = next > 0 ? `${next}px` : "";
    };
    sync();
    const stop = subscribeKeyboardBand(sync);
    return () => {
      stop();
      row.style.marginBottom = "";
    };
  }, [inputRef]);

  // Restaure le curseur après une insertion par la barre de touches.
  useLayoutEffect(() => {
    if (caret.current !== null && inputRef.current) {
      inputRef.current.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [t.input, inputRef]);

  /** Insère au curseur (remplace la sélection), comme une frappe ; le champ garde (ou prend) le focus. */
  const insert = (text: string) => {
    const el = inputRef.current;
    if (!(t.busy && !t.awaitingInput)) {
      const start = el?.selectionStart ?? t.input.length;
      const end = el?.selectionEnd ?? t.input.length;
      caret.current = start + text.length;
      t.setInput(t.input.slice(0, start) + text + t.input.slice(end));
    }
    el?.focus();
  };
  const andFocus = (action: () => void) => () => {
    action();
    inputRef.current?.focus();
  };
  // « ^C », la notation du terminal : un libellé court, pour que les 14 touches tiennent en deux rangées sur un
  // téléphone de 375 px (« Ctrl+C » faisait passer la dernière touche sur une troisième rangée).
  const ctrlC: SymbolKey = { label: "^C", aria: "Interrompre (Ctrl+C)", action: andFocus(t.cancel) };
  /**
   * Tab y est la complétion du terminal (comme la touche Tab), pas une indentation : le clavier d'un téléphone
   * n'a pas de Tab, et seule cette barre reste visible au-dessus du clavier. Invite de mot de passe : ni
   * symboles du shell, ni complétion, ni historique (sans effet dans une invite) ; Ctrl+C reste, pour l'abandonner.
   */
  const keys: readonly SymbolKey[] = t.masked
    ? [ctrlC]
    : [
        { label: "Tab", aria: "Tabulation (complétion)", action: andFocus(t.completeInput) },
        { label: "↑", aria: "Historique précédent", action: andFocus(t.historyUp) },
        { label: "↓", aria: "Historique suivant", action: andFocus(t.historyDown) },
        ctrlC,
        ...SHELL_SYMBOLS,
      ];

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Le Entrée qui valide une composition IME (clavier mobile) ne doit pas envoyer la commande.
    if (e.nativeEvent.isComposing) return;
    const locked = t.busy && !t.awaitingInput;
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
      (locked || e.currentTarget.selectionStart === e.currentTarget.selectionEnd) // sinon : copie native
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
        onScroll={onLogScroll}
        // Zone de texte (sélection possible) : un clic place le focus sur la ligne de commande.
        className="min-h-0 flex-1 cursor-text overflow-y-auto p-3 text-sm"
      >
        {t.lines.map((l) => (
          <div key={l.id} className={`whitespace-pre-wrap break-words ${l.kind === "stderr" ? "text-alerte" : ""}`}>
            {l.kind === "prompt" && <span className="text-sodium">{l.prompt}</span>}
            {l.text || (l.kind === "prompt" ? "" : " ")}
          </div>
        ))}
      </div>
      {t.suggestions.length > 0 && (
        // Rétrécit (et défile) plutôt que de pousser la ligne de saisie hors de l'écran : écran court, clavier ouvert.
        <div role="group" aria-label="Suggestions" className="flex min-h-0 flex-wrap gap-1 overflow-y-auto border-t border-trait/40 px-2 py-1">
          {t.suggestions.slice(0, MAX_CHIPS).map((s) => (
            <button
              key={s}
              type="button"
              className="min-h-11 rounded-control border border-trait bg-encre px-3 text-sm text-papier transition-colors touch-manipulation hover:border-brume hover:bg-trait/20"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                t.applySuggestion(s);
                inputRef.current?.focus();
              }}
            >
              {s}
            </button>
          ))}
          {t.suggestions.length > MAX_CHIPS && (
            // Comme bash (« Display all N possibilities? ») : au-delà, on affine en tapant plus de lettres.
            <span className="flex min-h-11 items-center px-2 text-sm text-brume">
              et {t.suggestions.length - MAX_CHIPS} autres… tape quelques lettres de plus
            </span>
          )}
        </div>
      )}
      {/* Une invite longue (question de ssh sur téléphone) passe sur plusieurs lignes et le champ passe dessous. */}
      <label
        ref={rowRef}
        className="flex flex-wrap items-center gap-x-2 border-t border-trait/40 px-3 py-2 focus-within:border-sodium focus-within:ring-2 focus-within:ring-inset focus-within:ring-sodium"
      >
        <span className={`max-w-full whitespace-pre-wrap break-words ${t.busy ? "text-papier" : "text-sodium"}`} aria-hidden="true">
          {t.prompt.trimEnd()}
        </span>
        <input
          ref={inputRef}
          aria-label={t.masked ? `Mot de passe demandé : ${t.prompt.trimEnd()}` : t.inMode ? `Réponse demandée : ${t.prompt.trimEnd()}` : "Commande"}
          type={t.masked ? "password" : "text"}
          value={t.input}
          readOnly={t.busy && !t.awaitingInput}
          placeholder={t.busy && !t.awaitingInput ? busyLabel : undefined}
          maxLength={MAX_COMMAND_LENGTH}
          onChange={(e) => t.setInput(e.target.value)}
          onKeyDown={onKeyDown}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          // Mot de passe fictif : jamais proposé ni enregistré par le gestionnaire de mots de passe.
          autoComplete={t.masked ? "new-password" : "off"}
          enterKeyHint="send"
          className="min-w-[10ch] flex-1 bg-transparent font-mono text-base text-papier caret-sodium outline-none placeholder:text-brume focus-visible:outline-none"
        />
      </label>
      <SymbolBar keys={keys} label="Touches du terminal" onInsert={insert} focusTarget={inputRef} />
    </div>
  );
}
