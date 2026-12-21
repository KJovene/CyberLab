import { useEffect, useLayoutEffect, useRef, type ChangeEvent, type KeyboardEvent } from "react";
import type { TerminalLine } from "@/domain/TerminalScreen";
import { keyboardBand, subscribeKeyboardBand } from "../input/keyboard";
import { SHELL_SYMBOLS, SymbolBar, type SymbolKey } from "../input/SymbolBar";
import { useCommandLine } from "./useCommandLine";

type Props = {
  lines: readonly TerminalLine[];
  prompt: string;
  /** Lignes déjà tapées, parcourues par les flèches. */
  history: readonly string[];
  onSubmit: (line: string) => void;
  /** Ctrl+C : `line` est la saisie abandonnée. */
  onAbandon: (line: string) => void;
  /** Ctrl+L. */
  onClear: () => void;
  className?: string;
};

/** Terminal : sortie des commandes, ligne de saisie et, sur écran tactile, barre de touches. */
export function TerminalView({ lines, prompt, history, onSubmit, onAbandon, onClear, className = "" }: Props) {
  const { input, edit, take, previous, next } = useCommandLine(history);
  const inputRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLLabelElement>(null);
  const caret = useRef<number | null>(null);

  // Suit le bas du journal : à chaque nouvelle ligne, et quand la zone se redimensionne (barre de touches, clavier)
  // — seulement si l'utilisateur y était déjà.
  const atBottom = useRef(true);
  /**
   * Position où le journal vient d'être recollé en bas. L'événement `scroll` de ce recollage est livré plus tard,
   * parfois après un nouveau rétrécissement pas encore traité : mesuré alors, le journal semblerait décollé. Ce
   * défilement-là n'est pas celui du joueur.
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
  }, [lines]);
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
  }, []);

  // Remet le curseur à sa place après une insertion par la barre de touches.
  useLayoutEffect(() => {
    if (caret.current !== null && inputRef.current) {
      inputRef.current.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [input]);

  const change = (event: ChangeEvent<HTMLInputElement>) => {
    const field = event.target;
    const limited = edit(field.value, field.selectionStart ?? field.value.length);
    if (limited.text === field.value) return;
    // Saisie raccourcie : corrigée tout de suite, sinon React remettrait le curseur en fin de ligne.
    field.value = limited.text;
    field.setSelectionRange(limited.caret, limited.caret);
  };
  /** Insère au curseur (remplace la sélection), comme une frappe ; le champ garde (ou prend) le focus. */
  const insert = (text: string) => {
    const start = inputRef.current?.selectionStart ?? input.length;
    const end = inputRef.current?.selectionEnd ?? input.length;
    const limited = edit(input.slice(0, start) + text + input.slice(end), start + text.length);
    if (limited.text !== input) caret.current = limited.caret;
    inputRef.current?.focus();
  };
  const submit = () => onSubmit(take());
  const abandon = () => onAbandon(take());

  const andFocus = (action: () => void) => () => {
    action();
    inputRef.current?.focus();
  };
  const keys: readonly SymbolKey[] = [
    { label: "↑", aria: "Historique précédent", action: andFocus(previous) },
    { label: "↓", aria: "Historique suivant", action: andFocus(next) },
    // « ^C », la notation du terminal : un libellé court, pour que les touches tiennent en deux rangées sur un téléphone.
    { label: "^C", aria: "Interrompre (Ctrl+C)", action: andFocus(abandon) },
    ...SHELL_SYMBOLS,
  ];

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Le Entrée qui valide une composition IME (clavier mobile) ne doit pas envoyer la commande.
    if (e.nativeEvent.isComposing) return;
    const hasSelection = e.currentTarget.selectionStart !== e.currentTarget.selectionEnd;
    const key = e.ctrlKey && e.key.length === 1 ? `Ctrl+${e.key.toUpperCase()}` : e.key;
    const actions: Record<string, (() => void) | undefined> = {
      Enter: submit,
      ArrowUp: previous,
      ArrowDown: next,
      // Avec une sélection : copie native.
      "Ctrl+C": hasSelection ? undefined : abandon,
      "Ctrl+L": onClear,
    };
    const action = actions[key];
    if (!action) return;
    e.preventDefault();
    action();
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
        {lines.map((l) => (
          <div key={l.id} className={`whitespace-pre-wrap break-words ${l.kind === "stderr" ? "text-alerte" : ""}`}>
            {l.kind === "prompt" && <span className="text-sodium">{l.prompt}</span>}
            {l.text || (l.kind === "prompt" ? "" : " ")}
          </div>
        ))}
      </div>
      {/* Une invite longue passe sur plusieurs lignes et le champ passe dessous. */}
      <label
        ref={rowRef}
        className="flex flex-wrap items-center gap-x-2 border-t border-trait/40 px-3 py-2 focus-within:border-sodium focus-within:ring-2 focus-within:ring-inset focus-within:ring-sodium"
      >
        <span className="max-w-full whitespace-pre-wrap break-words text-sodium" aria-hidden="true">
          {prompt.trimEnd()}
        </span>
        <input
          ref={inputRef}
          aria-label="Commande"
          type="text"
          value={input}
          onChange={change}
          onKeyDown={onKeyDown}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="off"
          enterKeyHint="send"
          className="min-w-[10ch] flex-1 bg-transparent font-mono text-base text-papier caret-sodium outline-none focus-visible:outline-none"
        />
      </label>
      <SymbolBar keys={keys} label="Touches du terminal" onInsert={insert} focusTarget={inputRef} />
    </div>
  );
}
