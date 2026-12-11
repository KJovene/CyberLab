"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { CodeEditor, type CodeEditorHandle } from "@/components/atelier/CodeEditor";
import { ConflictBar } from "@/components/atelier/ConflictBar";
import { FileTree } from "@/components/atelier/FileTree";
import { SaveIndicator } from "@/components/atelier/SaveIndicator";
import { SymbolBar } from "@/components/atelier/SymbolBar";
import type { Library, OpenFile } from "@/components/atelier/useLibrary";
import { Button } from "@/components/ui/Button";
import type { WorldScriptState } from "./useWorldScripts";

/** Copie du script bash affiché dans la machine de la mission (`~/scripts/<chemin>`). */
export type WorldCopy = {
  state: WorldScriptState;
  /** Dernière copie refusée (version modifiée au terminal, droits, taille…). */
  error: string | null;
  /** Copie (ou remplacement, état `diverged`) demandé par le joueur. */
  onCopy: () => void;
};

const WORLD_TEXT: Record<WorldScriptState, string> = {
  copied: "Copié dans ta machine",
  absent: "Pas encore dans ta machine : enregistre ou exécute pour le copier",
  stale: "Ta machine a la version précédente : enregistre ou exécute pour la mettre à jour",
  diverged: "Ta machine a une autre version (modifiée dans le terminal)",
};

type Props = {
  lib: Library;
  /** Exécution possible sur cette page (isolation cross-origin) ; `null` avant l'hydratation. */
  supported: boolean | null;
  /** Un script (ou une commande de script) est en cours. */
  busy: boolean;
  /** Lance le fichier tel qu'il est dans l'éditeur (la sortie s'affiche dans le terminal). */
  onRun: (file: OpenFile) => void;
  onStop: () => void;
  /** Raison pour laquelle un script ne peut pas démarrer maintenant (programme interactif, session ssh). */
  blocked?: string | null;
  /** Script bash affiché : état de sa copie dans la machine (`null` pour un fichier Python ou JavaScript). */
  world?: WorldCopy | null;
  /** Fichier ouvert par le joueur dans la bibliothèque (un script bash absent de la machine y est copié). */
  onOpened?: (file: OpenFile) => void;
  className?: string;
};

/**
 * Onglet Code d'une mission : la bibliothèque de scripts (la même que dans l'Atelier) et l'éditeur.
 * « Exécuter » lance le fichier contre le réseau simulé de la mission ; sa sortie s'affiche dans le terminal.
 * Un script bash (.sh) est copié dans ~/scripts de la machine (bandeau « Copié dans ta machine ») et
 * « Exécuter » le lance dans le terminal (`bash ~/scripts/…`).
 * Ordinateur : fichiers à gauche, éditeur à droite. Mobile : l'éditeur, ou la liste des fichiers (« Fichiers »).
 */
export function CodePanel({ lib, supported, busy, onRun, onStop, blocked = null, world = null, onOpened, className = "" }: Props) {
  const blockedId = useId();
  const editor = useRef<CodeEditorHandle>(null);
  const [showFiles, setShowFiles] = useState(false);
  const [creating, setCreating] = useState(false);
  const file = lib.current;
  // Mobile : la liste remplace l'éditeur quand elle est demandée, ou tant qu'aucun fichier n'est ouvert.
  const filesShown = showFiles || creating || (file === null && lib.opening === null);
  // Un script bash s'exécute dans le terminal (moteur) : pas besoin de l'isolation cross-origin.
  const runtimeOk = file?.language === "bash" || supported === true;
  // Pas d'exécution pendant l'ouverture d'un fichier : ce serait l'ancien fichier qui s'exécuterait.
  const canRun = runtimeOk && file !== null && lib.opening === null && !busy && blocked === null;

  function run() {
    const snapshot = lib.snapshot();
    if (!snapshot || !canRun) return;
    // Enregistré à l'exécution (en parallèle : l'exécution utilise le contenu de l'éditeur).
    void lib.flush();
    onRun(snapshot);
  }

  // Ctrl+Entrée (⌘+Entrée sur Mac) exécute, comme dans l'Atelier ; intercepté avant CodeMirror.
  function onKeyDownCapture(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      run();
    }
  }

  return (
    <section
      aria-label="Code"
      onKeyDownCapture={onKeyDownCapture}
      className={`flex min-h-0 flex-col overflow-hidden rounded-panel bg-ardoise ${className}`}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-trait/60 px-2 py-1">
        <Button
          variant="ghost"
          className="lg:hidden"
          aria-expanded={filesShown}
          aria-controls="mission-bibliotheque"
          onClick={() => setShowFiles((s) => !s)}
        >
          Fichiers
        </Button>
        <div className="order-last flex w-full min-w-0 items-center gap-2 lg:order-none lg:w-auto lg:flex-1">
          <p className="min-w-0 truncate font-mono text-base text-brume" title={file?.path}>
            {file?.path ?? ""}
          </p>
          <SaveIndicator save={lib.save} className="truncate" />
        </div>
        <div className="ml-auto flex gap-2">
          <Button
            variant="primary"
            onClick={run}
            disabled={!canRun}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            title="Ctrl+Entrée"
            aria-describedby={blocked !== null && !busy ? blockedId : undefined}
          >
            Exécuter
          </Button>
          <Button variant="danger" onClick={onStop} disabled={!busy}>
            Arrêter
          </Button>
        </div>
      </div>

      {blocked !== null && !busy ? (
        <p id={blockedId} className="shrink-0 border-b border-trait/60 px-3 py-2 text-base text-brume">
          Exécution indisponible : {blocked}
        </p>
      ) : null}

      {file && world ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-trait/60 px-3 py-1">
          <p className={`min-w-0 flex-1 text-base ${world.state === "copied" ? "text-signal" : "text-brume"}`} aria-live="polite">
            {WORLD_TEXT[world.state]} : <span className="font-mono">~/scripts/{file.path}</span>
          </p>
          {world.state !== "copied" ? (
            <Button variant="ghost" onClick={world.onCopy} disabled={busy}>
              {world.state === "diverged" ? "Remplacer la version de la machine" : "Copier dans la machine"}
            </Button>
          ) : null}
          {world.error ? (
            <p role="alert" className="w-full text-base text-alerte">
              {world.error}
            </p>
          ) : null}
        </div>
      ) : null}

      {supported === false && file?.language !== "bash" ? (
        <p className="shrink-0 border-b border-sodium px-3 py-2 text-base text-papier">
          Ce navigateur ne peut pas exécuter de code sur cette page (isolation cross-origin absente).
        </p>
      ) : null}

      <div className="flex min-h-0 flex-1">
        <aside
          id="mission-bibliotheque"
          aria-label="Bibliothèque"
          className={`relative min-h-0 flex-1 overflow-y-auto p-2 lg:block lg:w-60 lg:flex-none lg:border-r lg:border-trait ${
            filesShown ? "" : "hidden"
          }`}
        >
          <div className="grid gap-2">
            <Button onClick={() => setCreating(true)} disabled={creating}>
              Nouveau fichier
            </Button>
            {lib.loadError ? (
              <>
                <p role="alert" className="text-base text-alerte">
                  {lib.loadError}
                </p>
                <Button onClick={() => void lib.reload()}>Réessayer</Button>
              </>
            ) : lib.files === null ? (
              <p className="text-base text-brume">Chargement de tes fichiers…</p>
            ) : (
              <FileTree
                files={lib.files}
                current={file?.path ?? null}
                onOpen={(path) => {
                  setShowFiles(false);
                  void lib.open(path).then(() => {
                    const opened = lib.snapshot();
                    if (opened?.path === path) onOpened?.(opened);
                  });
                }}
                creating={creating}
                onCreate={async (path) => {
                  const failure = await lib.create(path);
                  if (!failure) {
                    setCreating(false);
                    setShowFiles(false);
                  }
                  return failure;
                }}
                onCancelCreate={() => setCreating(false)}
                onRename={lib.rename}
                onDelete={lib.remove}
                unsaved={lib.unsaved}
                unsavedErrors={lib.unsavedErrors}
              />
            )}
          </div>
        </aside>

        <div className={`min-h-0 min-w-0 flex-1 flex-col lg:flex ${filesShown ? "hidden" : "flex"}`}>
          {file ? <ConflictBar conflict={lib.conflict} onResolve={(choice) => void lib.resolveConflict(choice)} /> : null}
          {file ? (
            <CodeEditor
              key={file.path}
              ref={editor}
              value={file.content}
              onChange={lib.edit}
              language={file.language}
              label={`Code de ${file.path}`}
              className="flex-1"
            />
          ) : (
            <p className="p-4 text-base text-brume">
              {lib.opening ? "Ouverture du fichier…" : "Choisis un fichier dans la bibliothèque, ou crée-en un."}
            </p>
          )}
          {file ? <SymbolBar language={file.language} onInsert={(text) => editor.current?.insert(text)} /> : null}
        </div>
      </div>
    </section>
  );
}
