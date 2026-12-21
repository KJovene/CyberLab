import { useRef, useState } from "react";
import { limitCommandLine } from "@/domain/commandLine";

/**
 * Ligne en cours de saisie et parcours de l'historique (flèches). `history` : lignes déjà tapées, de la plus
 * ancienne à la plus récente.
 */
export function useCommandLine(history: readonly string[]) {
  const [input, setInput] = useState("");
  /** Place dans l'historique ; `null` : le joueur tape sa propre ligne, gardée dans `draft` s'il part la chercher. */
  const [position, setPosition] = useState<number | null>(null);
  const draft = useRef("");

  /** Saisie du joueur, curseur en `caret` ; renvoie la ligne ramenée à sa limite et la place du curseur. */
  function edit(text: string, caret: number) {
    const limited = limitCommandLine(text, caret);
    setInput(limited.text);
    setPosition(null);
    return limited;
  }

  /** Vide le champ et renvoie ce qu'il contenait. */
  function take(): string {
    setInput("");
    setPosition(null);
    return input;
  }

  function previous() {
    if (history.length === 0) return;
    if (position === null) draft.current = input;
    const next = Math.max(0, (position ?? history.length) - 1);
    setPosition(next);
    setInput(history[next]);
  }

  function next() {
    if (position === null) return;
    const following = position + 1;
    setPosition(following < history.length ? following : null);
    setInput(history[following] ?? draft.current);
  }

  return { input, edit, take, previous, next };
}
