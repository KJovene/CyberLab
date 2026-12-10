"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

/** `out` : stdout ; `err` : stderr (Alerte) ; `info` : messages de l'Atelier (début, fin, arrêt). */
export type OutputKind = "out" | "err" | "info";

/** Ligne affichée ; `open` : pas encore terminée par un saut de ligne (la suite du même flux la prolonge). */
export type OutputLine = { id: number; kind: OutputKind; text: string; open: boolean };

export type OutputState = {
  lines: OutputLine[];
  /** Lignes plus anciennes retirées de l'affichage. */
  dropped: number;
  /** Une ligne trop longue a été coupée par le début. */
  truncated: boolean;
  nextId: number;
};

/** Plafonds de l'affichage : un déluge de `print` ne doit pas figer la page (rendu du DOM). */
export const MAX_OUTPUT_LINES = 2000;
export const MAX_OUTPUT_CHARS = 200_000;

export const EMPTY_OUTPUT: OutputState = { lines: [], dropped: 0, truncated: false, nextId: 0 };

/** Ajoute un morceau de sortie ; ne garde que les dernières lignes dans les plafonds. */
export function appendOutput(state: OutputState, kind: OutputKind, text: string): OutputState {
  if (text === "") return state;
  const lines = state.lines.slice();
  let { nextId, truncated } = state;
  const parts = text.split("\n");
  // Termine par « \n » : la dernière ligne est complète (le morceau vide qui suit n'est pas une ligne).
  const endsClosed = parts[parts.length - 1] === "";
  if (endsClosed) parts.pop();

  parts.forEach((part, i) => {
    const open = i === parts.length - 1 && !endsClosed;
    const last = lines[lines.length - 1];
    if (i === 0 && last?.open && last.kind === kind) {
      lines[lines.length - 1] = { ...last, text: last.text + part, open };
    } else {
      lines.push({ id: nextId++, kind, text: part, open });
    }
  });

  let dropped = state.dropped;
  if (lines.length > MAX_OUTPUT_LINES) {
    const extra = lines.length - MAX_OUTPUT_LINES;
    lines.splice(0, extra);
    dropped += extra;
  }
  let total = 0;
  for (const l of lines) total += l.text.length;
  let cut = 0;
  while (total > MAX_OUTPUT_CHARS && cut < lines.length - 1) {
    total -= lines[cut].text.length;
    cut++;
  }
  if (cut > 0) {
    lines.splice(0, cut);
    dropped += cut;
  }
  if (total > MAX_OUTPUT_CHARS) {
    // Une seule ligne géante (sans saut de ligne) : on en garde la fin.
    const only = lines[0];
    lines[0] = { ...only, text: only.text.slice(only.text.length - MAX_OUTPUT_CHARS) };
    truncated = true;
  }
  return { lines, dropped, truncated, nextId };
}

const KIND_CLASS: Record<OutputKind, string> = {
  out: "text-papier",
  err: "text-alerte",
  info: "text-brume italic",
};

type Props = {
  lines: OutputLine[];
  dropped?: number;
  /** Invite d'`input()` en attente, ou `null`. */
  pendingPrompt: string | null;
  onSubmitInput: (value: string) => void;
  className?: string;
};

/** Sortie d'une exécution (stdout, stderr en Alerte) avec saisie en ligne pour `input()`. */
export function OutputPanel({ lines, dropped = 0, pendingPrompt, onSubmitInput, className = "" }: Props) {
  const logRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [answer, setAnswer] = useState("");
  const inputId = useId();

  const onScroll = () => {
    const el = logRef.current;
    if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 4;
  };
  // Suit le bas de la sortie si l'utilisateur y était (sinon on le laisse relire plus haut).
  useEffect(() => {
    const el = logRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [lines, pendingPrompt]);

  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmitInput(answer);
    setAnswer("");
  }

  return (
    <div
      ref={logRef}
      onScroll={onScroll}
      className={`min-h-0 overflow-auto bg-ardoise p-3 font-mono text-base leading-[1.35] ${className}`}
    >
      <div role="log" aria-label="Sortie" aria-live="polite">
        {dropped > 0 ? (
          <p className="text-brume italic">
            … {dropped} {dropped > 1 ? "lignes plus anciennes masquées" : "ligne plus ancienne masquée"}
          </p>
        ) : null}
        {lines.map((l) => (
          <div key={l.id} className={`break-words whitespace-pre-wrap ${KIND_CLASS[l.kind]}`}>
            {l.text === "" ? " " : l.text}
          </div>
        ))}
      </div>
      {pendingPrompt !== null ? (
        <form onSubmit={submit} className="flex flex-wrap items-center">
          {/* L'invite n'est écrite dans la sortie qu'avec la réponse (comme dans un terminal). */}
          <label htmlFor={inputId} className="whitespace-pre-wrap text-papier">
            {pendingPrompt}
          </label>
          <input
            id={inputId}
            aria-label={`Saisie demandée : ${pendingPrompt.trim()}`}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            autoFocus
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="send"
            className="min-h-11 min-w-[8rem] flex-1 border-b border-sodium bg-transparent font-mono text-base text-papier caret-sodium outline-none focus-visible:outline-2 focus-visible:outline-sodium"
          />
        </form>
      ) : null}
    </div>
  );
}
