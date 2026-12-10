"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { EditorHandle, EditorLanguage } from "./codemirror";

export type CodeEditorHandle = {
  /** Remplace la sélection par `text` (barre de symboles) et garde le focus dans l'éditeur. */
  insert(text: string): void;
  focus(): void;
};

type Props = {
  value: string;
  onChange: (value: string) => void;
  language: EditorLanguage;
  /** Nom accessible de la zone de code. */
  label?: string;
  /** Lignes renvoyées à la ligne sur tout écran (sinon seulement sous `lg`). Lu à la création. */
  wrap?: boolean;
  className?: string;
  ref?: Ref<CodeEditorHandle>;
};

/**
 * Éditeur de code (CodeMirror 6, chargé à la demande côté navigateur). Contrôlé : `value` change le
 * document quand il diffère (fichier ouvert ou rechargé), chaque frappe appelle `onChange`.
 */
export function CodeEditor({ value, onChange, language, label = "Code", wrap = false, className = "", ref }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorHandle | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // Dernières props, lues par l'éditeur créé de façon asynchrone.
  const latest = useRef({ value, onChange, language, label, wrap });
  useEffect(() => {
    latest.current = { value, onChange, language, label, wrap };
  });

  useEffect(() => {
    let cancelled = false;
    let handle: EditorHandle | null = null;
    import("./codemirror")
      .then(({ createEditor }) => {
        if (cancelled || !host.current) return;
        const { value: doc, language: lang, label: name, wrap: wrapLines } = latest.current;
        handle = createEditor({
          parent: host.current,
          doc,
          language: lang,
          label: name,
          wrap: wrapLines,
          onChange: (v) => latest.current.onChange(v),
        });
        editor.current = handle;
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      handle?.destroy();
      editor.current = null;
    };
  }, []);

  useEffect(() => {
    const e = editor.current;
    if (e && e.view.state.doc.toString() !== value) e.setDoc(value);
  }, [value, ready]);

  useEffect(() => {
    editor.current?.setLanguage(language);
  }, [language, ready]);

  useEffect(() => {
    editor.current?.setLabel(label);
  }, [label, ready]);

  useImperativeHandle(
    ref,
    () => ({
      insert(text) {
        const view = editor.current?.view;
        if (!view) return;
        view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: "input" });
        view.focus();
      },
      focus() {
        editor.current?.view.focus();
      },
    }),
    [],
  );

  return (
    <div className={`relative min-h-0 min-w-0 ${className}`}>
      <div ref={host} className="h-full" data-ready={ready} />
      {!ready ? (
        <p role="status" className="absolute inset-0 p-4 text-base text-brume">
          {failed ? "Impossible de charger l'éditeur — recharge la page." : "Chargement de l'éditeur…"}
        </p>
      ) : null}
    </div>
  );
}
