"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { Group, Panel, usePanelRef } from "react-resizable-panels";
import { scriptCommandLine } from "@/engine/game/runActions";
import { CodeRunner, isCodeRunnerSupported, type RunnerStatus } from "@/runtime/CodeRunner";
import { EXIT_INTERRUPTED } from "@/runtime/protocol";
import { MenuButton } from "@/components/shell/MenuButton";
import { Button } from "@/components/ui/Button";
import { useSavedLayout } from "@/components/ui/panelLayout";
import { ResizeHandle } from "@/components/ui/ResizeHandle";
import { useDesktopLayout } from "@/components/ui/useDesktopLayout";
import { CodeEditor, type CodeEditorHandle } from "./CodeEditor";
import { ConflictBar } from "./ConflictBar";
import { FileTree } from "./FileTree";
import { appendOutput, EMPTY_OUTPUT, MAX_OUTPUT_CHARS, OutputPanel, type OutputKind, type OutputState } from "./OutputPanel";
import { SaveIndicator } from "./SaveIndicator";
import { SymbolBar } from "@/components/input/SymbolBar";
import { useLibrary } from "./useLibrary";

type Tab = "fichiers" | "code" | "sortie";

const TABS: { id: Tab; label: string }[] = [
  { id: "fichiers", label: "Fichiers" },
  { id: "code", label: "Code" },
  { id: "sortie", label: "Sortie" },
];

const subscribeNothing = () => () => {};

/** Onglets du mobile (sous `lg`) : un panneau à la fois, comme l'écran de mission. */
function AtelierTabs({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  return (
    <div
      role="tablist"
      aria-label="Sections de l'Atelier"
      className="flex shrink-0 border-t border-trait bg-ardoise pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          onClick={() => onChange(t.id)}
          className={`min-h-12 flex-1 touch-manipulation border-t-2 text-base transition-colors hover:bg-trait/20 hover:text-papier ${
            tab === t.id ? "border-sodium font-bold text-papier" : "border-transparent text-brume"
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Panneaux de l'Atelier (clés des tailles mémorisées) : groupe fichiers | travail, puis code | sortie dans « travail ». */
const OUTER_PANELS = ["panneau-fichiers", "panneau-travail"] as const;
const WORK_PANELS = ["panneau-code", "panneau-sortie"] as const;
/** Tailles par défaut : celles de la mise en page en CSS (`lg:w-72`, sortie `lg:h-2/5` / `xl:w-2/5`). */
const FILES_WIDTH = "18rem";
const OUTPUT_SIZE = "40%";

/**
 * Ordinateur (au-dessus de `lg`) : fichiers | (code + sortie). La sortie reste en bas en `lg` et passe à droite
 * en `xl`, comme avant ; chaque disposition a ses tailles (`atelier-lg`, `atelier-xl`). Minimums : fichiers
 * 12 rem (arborescence lisible), zone de travail 50 %, code 30 %, sortie 9 rem (en-tête et ~4 lignes).
 */
function AtelierPanels({ layout, files, editor, output }: { layout: "lg" | "xl"; files: ReactNode; editor: ReactNode; output: ReactNode }) {
  const id = layout === "lg" ? "atelier-lg" : "atelier-xl";
  const outer = useSavedLayout(id, OUTER_PANELS);
  const work = useSavedLayout(id, WORK_PANELS);
  const filesPanel = usePanelRef();
  const outputPanel = usePanelRef();
  const stacked = layout === "lg";
  return (
    <Group id={`panneaux-${id}`} orientation="horizontal" defaultLayout={outer.defaultLayout} onLayoutChanged={outer.onLayoutChanged}>
      {/* `relative` : les textes `sr-only` restent contenus dans le panneau qui défile. */}
      <Panel id="panneau-fichiers" panelRef={filesPanel} defaultSize={FILES_WIDTH} minSize="12rem" className="relative min-h-0">
        {files}
      </Panel>
      <ResizeHandle
        label="Redimensionner la bibliothèque"
        orientation="horizontal"
        onReset={() => {
          outer.forget();
          filesPanel.current?.resize(FILES_WIDTH);
        }}
      />
      <Panel id="panneau-travail" minSize="50%" className="flex min-h-0 min-w-0" style={{ overflow: "hidden" }}>
        <Group
          id={`panneaux-${id}-travail`}
          orientation={stacked ? "vertical" : "horizontal"}
          defaultLayout={work.defaultLayout}
          onLayoutChanged={work.onLayoutChanged}
        >
          <Panel id="panneau-code" minSize="30%" className="flex min-h-0 min-w-0 flex-col" style={{ overflow: "hidden" }}>
            {editor}
          </Panel>
          <ResizeHandle
            label="Redimensionner la sortie"
            orientation={stacked ? "vertical" : "horizontal"}
            onReset={() => {
              work.forget();
              outputPanel.current?.resize(OUTPUT_SIZE);
            }}
          />
          <Panel
            id="panneau-sortie"
            panelRef={outputPanel}
            defaultSize={OUTPUT_SIZE}
            minSize="9rem"
            className="flex min-h-0 min-w-0 flex-col"
            style={{ overflow: "hidden" }}
          >
            {output}
          </Panel>
        </Group>
      </Panel>
    </Group>
  );
}

function runStatusText(status: RunnerStatus, lang: string | null, exitCode: number | null): string {
  if (status === "loading") return lang === "python" ? "Chargement de Python…" : "Chargement…";
  if (status === "running") return "Exécution en cours…";
  if (exitCode === null) return "";
  return exitCode === EXIT_INTERRUPTED ? "Arrêté." : `Terminé, code de sortie : ${exitCode}`;
}

/**
 * L'Atelier : bibliothèque de scripts, éditeur et exécution (Python, JavaScript) hors mission —
 * pas de réseau simulé ici. Ordinateur : fichiers à gauche, éditeur au centre, sortie en bas
 * (à droite sur grand écran), sections redimensionnables. Mobile : onglets Fichiers / Code / Sortie.
 */
export function Atelier() {
  const lib = useLibrary();
  const runner = useRef<CodeRunner | null>(null);
  const editor = useRef<CodeEditorHandle>(null);
  /** `null` au rendu serveur et avant l'hydratation. */
  const supported = useSyncExternalStore(subscribeNothing, isCodeRunnerSupported, () => null);
  /** Au-dessus de `lg` : sections redimensionnables (sinon onglets ; `null` aussi avant l'hydratation). */
  const desktop = useDesktopLayout();
  const [status, setStatus] = useState<RunnerStatus>("idle");
  const [runLang, setRunLang] = useState<string | null>(null);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [output, setOutput] = useState<OutputState>(EMPTY_OUTPUT);
  const [prompt, setPrompt] = useState<string | null>(null);
  const answer = useRef<((value: string) => void) | null>(null);
  const [tab, setTab] = useState<Tab>("code");
  const [creating, setCreating] = useState(false);

  // Sortie regroupée par image : un déluge de petits messages ne provoque qu'un rendu par image.
  const pending = useRef<[OutputKind, string][]>([]);
  const pendingChars = useRef(0);
  const frame = useRef<number | null>(null);

  const flushOutput = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    const chunks = pending.current;
    if (chunks.length === 0) return;
    pending.current = [];
    pendingChars.current = 0;
    setOutput((s) => chunks.reduce((acc, [kind, text]) => appendOutput(acc, kind, text), s));
  };

  const push = (kind: OutputKind, text: string) => {
    pending.current.push([kind, text]);
    pendingChars.current += text.length;
    // Onglet en arrière-plan (images suspendues) : on ne laisse pas la file grossir sans fin.
    if (pendingChars.current > MAX_OUTPUT_CHARS) flushOutput();
    else if (frame.current === null) frame.current = requestAnimationFrame(flushOutput);
  };

  useEffect(() => {
    // Effet (pas de rendu serveur) ; workers détruits quand la page est masquée ou quittée.
    const r = new CodeRunner();
    r.onStatus = setStatus;
    runner.current = r;
    return () => {
      r.dispose();
      runner.current = null;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, []);

  const busy = status !== "idle";
  const file = lib.current;
  // Un script bash s'exécute dans le terminal d'une mission (il y est copié dans ~/scripts), pas ici.
  const bashFile = file?.language === "bash";
  // Pas d'exécution pendant l'ouverture d'un fichier : ce serait l'ancien fichier qui s'exécuterait.
  const canRun = supported === true && file !== null && !bashFile && lib.opening === null && !busy;

  async function run() {
    const r = runner.current;
    const file = lib.snapshot();
    if (!r || !file || file.language === "bash" || !canRun) return;
    // Enregistré à l'exécution (en parallèle : l'exécution utilise le contenu de l'éditeur).
    void lib.flush();
    pending.current = [];
    pendingChars.current = 0;
    setOutput(appendOutput(EMPTY_OUTPUT, "info", `${scriptCommandLine(file.language, file.path)}\n`));
    setExitCode(null);
    setRunLang(file.language);
    setTab("sortie");
    const result = await r.run({
      lang: file.language,
      code: file.content,
      file: file.path,
      network: null,
      onStdout: (t) => push("out", t),
      onStderr: (t) => push("err", t),
      onInputRequest: (p) =>
        new Promise<string>((resolve) => {
          flushOutput();
          answer.current = resolve;
          setPrompt(p);
        }),
    });
    answer.current = null;
    setPrompt(null);
    flushOutput();
    setExitCode(result.exitCode);
  }

  function submitInput(value: string) {
    answer.current?.(value);
    answer.current = null;
    setPrompt(null);
  }

  // Ctrl+Entrée (⌘+Entrée sur Mac) exécute, où que soit le focus ; intercepté avant CodeMirror.
  function onKeyDownCapture(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      void run();
    }
  }

  const runStatus = runStatusText(status, runLang, exitCode);

  // Contenus des trois sections : les mêmes en onglets (sous `lg`) et en sections redimensionnables (au-dessus).
  const filesContent = lib.loadError ? (
    <div className="grid gap-2">
      <p role="alert" className="text-base text-alerte">
        {lib.loadError}
      </p>
      <Button onClick={() => void lib.reload()}>Réessayer</Button>
    </div>
  ) : lib.files === null ? (
    <p className="text-base text-brume">Chargement de tes fichiers…</p>
  ) : (
    <FileTree
      files={lib.files}
      current={file?.path ?? null}
      onOpen={(path) => {
        setTab("code");
        void lib.open(path);
      }}
      creating={creating}
      onCreate={async (path) => {
        const failure = await lib.create(path);
        if (!failure) {
          setCreating(false);
          setTab("code");
        }
        return failure;
      }}
      onCancelCreate={() => setCreating(false)}
      onRename={lib.rename}
      onDelete={lib.remove}
      unsaved={lib.unsaved}
      unsavedErrors={lib.unsavedErrors}
    />
  );
  const editorContent = (
    <>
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
          {lib.files?.length === 0 || lib.files === null
            ? "Crée un fichier pour commencer à coder."
            : "Choisis un fichier dans la bibliothèque."}
        </p>
      )}
      {file ? <SymbolBar language={file.language} onInsert={(text) => editor.current?.insert(text)} /> : null}
    </>
  );
  const outputContent = (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-trait/60 bg-ardoise px-3 py-1">
        <h2 id="atelier-sortie" className="shrink-0 text-base font-bold text-papier">
          Sortie
        </h2>
        <p role="status" aria-label="Exécution" className="min-w-0 flex-1 truncate text-sm text-brume">
          {runStatus}
        </p>
        <Button variant="ghost" onClick={() => setOutput(EMPTY_OUTPUT)} disabled={busy || output.lines.length === 0}>
          Effacer
        </Button>
      </div>
      <OutputPanel
        lines={output.lines}
        dropped={output.dropped}
        pendingPrompt={prompt}
        onSubmitInput={submitInput}
        className="flex-1"
      />
    </>
  );

  return (
    <div
      data-hydrated={supported !== null}
      onKeyDownCapture={onKeyDownCapture}
      className="flex h-[100dvh] flex-col bg-encre pt-[env(safe-area-inset-top)]"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-trait px-2 py-2 lg:flex-nowrap lg:px-3">
        {/* Téléphone : ouvre la navigation en tiroir (dès `md`, la barre latérale est toujours affichée). */}
        <MenuButton className="-ml-1" />
        <h1 className="shrink-0 font-mono text-lg font-bold text-papier">Atelier</h1>
        <p className="min-w-0 flex-1 truncate font-mono text-base text-brume" title={file?.path}>
          {file?.path ?? ""}
        </p>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2 lg:w-auto lg:flex-nowrap">
          <SaveIndicator save={lib.save} />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              onClick={run}
              disabled={!canRun}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              title="Ctrl+Entrée"
            >
              Exécuter
            </Button>
            <Button variant="danger" onClick={() => runner.current?.stop()} disabled={!busy}>
              Arrêter
            </Button>
            <Button
              onClick={() => {
                setCreating(true);
                setTab("fichiers");
              }}
            >
              Nouveau fichier
            </Button>
          </div>
        </div>
      </header>

      {supported === false ? (
        <p className="shrink-0 border-b border-sodium bg-ardoise px-3 py-2 text-base text-papier">
          Ce navigateur ne peut pas exécuter de code sur cette page (isolation cross-origin absente). Tu peux quand
          même écrire et enregistrer tes scripts.
        </p>
      ) : null}

      {bashFile ? (
        <p className="shrink-0 border-b border-trait bg-ardoise px-3 py-2 text-base text-brume">
          Un script bash s&apos;exécute dans le terminal d&apos;une mission : ouvre-le dans l&apos;onglet Code de la
          mission, il y est copié dans ~/scripts (puis « bash scripts/{file.path} »).
        </p>
      ) : null}

      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {desktop ? (
          <AtelierPanels
            // Une disposition, ses tailles : passer de `lg` à `xl` monte le groupe de l'autre disposition.
            key={desktop === "lg" ? "lg" : "xl"}
            layout={desktop === "lg" ? "lg" : "xl"}
            files={
              <aside aria-label="Bibliothèque" className="p-2">
                {filesContent}
              </aside>
            }
            editor={
              <section aria-label="Éditeur" className="flex min-h-0 min-w-0 flex-1 flex-col">
                {editorContent}
              </section>
            }
            output={
              <section aria-labelledby="atelier-sortie" className="flex min-h-0 min-w-0 flex-1 flex-col">
                {outputContent}
              </section>
            }
          />
        ) : (
          <>
            <aside
              aria-label="Bibliothèque"
              className={`relative min-h-0 flex-1 overflow-y-auto p-2 lg:block lg:w-72 lg:flex-none lg:border-r lg:border-trait ${
                tab === "fichiers" ? "" : "hidden"
              }`}
            >
              {filesContent}
            </aside>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col xl:flex-row">
              <section
                aria-label="Éditeur"
                className={`min-h-0 min-w-0 flex-1 flex-col lg:flex ${tab === "code" ? "flex" : "hidden"}`}
              >
                {editorContent}
              </section>

              <section
                aria-labelledby="atelier-sortie"
                className={`min-h-0 min-w-0 flex-col border-trait lg:flex lg:h-2/5 lg:flex-none lg:border-t xl:h-auto xl:w-2/5 xl:border-t-0 xl:border-l ${
                  tab === "sortie" ? "flex flex-1" : "hidden"
                }`}
              >
                {outputContent}
              </section>
            </div>
          </>
        )}
      </main>

      <AtelierTabs tab={tab} onChange={setTab} />
    </div>
  );
}
