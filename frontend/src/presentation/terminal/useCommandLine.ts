import { useRef, type RefObject } from "react";
import { limitCommandLine } from "@/domain/commandLine";

/**
 * Ligne en cours de saisie et parcours de l'historique (flèches). `history` : lignes déjà tapées, de la plus
 * ancienne à la plus récente.
 *
 * Le texte n'est que dans le champ, jamais dans une propriété de React : React recopierait la valeur d'un champ
 * contrôlé dans son attribut `value`, où un mot de passe se lirait en clair.
 */
export function useCommandLine(history: readonly string[], fieldRef: RefObject<HTMLInputElement | null>) {
  /** Place dans l'historique ; `null` : le joueur tape sa propre ligne, gardée dans `draft` s'il part la chercher. */
  const position = useRef<number | null>(null);
  const draft = useRef("");

  function write(text: string) {
    if (fieldRef.current) fieldRef.current.value = text;
  }

  /** Nouvelle saisie du joueur, curseur en `caret` : ramenée à sa limite, sinon laissée telle quelle. */
  function edit(text: string, caret: number) {
    position.current = null;
    const limited = limitCommandLine(text, caret);
    if (limited.text === fieldRef.current?.value) return;
    write(limited.text);
    fieldRef.current?.setSelectionRange(limited.caret, limited.caret);
  }

  /** Insère `text` au curseur, ou à la place de la sélection, comme une frappe. */
  function insert(text: string) {
    const field = fieldRef.current;
    if (!field) return;
    const { value } = field;
    const start = field.selectionStart ?? value.length;
    const end = field.selectionEnd ?? value.length;
    edit(value.slice(0, start) + text + value.slice(end), start + text.length);
  }

  /** Vide le champ et renvoie ce qu'il contenait. */
  function take(): string {
    const text = fieldRef.current?.value ?? "";
    write("");
    position.current = null;
    return text;
  }

  function previous() {
    if (history.length === 0) return;
    if (position.current === null) draft.current = fieldRef.current?.value ?? "";
    position.current = Math.max(0, (position.current ?? history.length) - 1);
    write(history[position.current]);
  }

  function next() {
    if (position.current === null) return;
    const following = position.current + 1;
    position.current = following < history.length ? following : null;
    write(history[following] ?? draft.current);
  }

  return { edit, insert, take, previous, next };
}
