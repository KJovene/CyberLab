import { useCallback, useEffect, useRef, useState } from "react";
import type { MissionRun } from "@/engine/game/missionRun";
import { MAX_SCRIPT_OUTPUT, type ScriptLang } from "@/engine/game/runActions";
import { CodeRunner, type RunnerStatus, type RunOptions } from "@/runtime/CodeRunner";
import { EXIT_INTERRUPTED } from "@/runtime/protocol";

/** Ce que l'écran de mission utilise du `CodeRunner` (remplaçable dans les tests). */
export type ScriptRunnerLike = {
  run(opts: RunOptions): Promise<{ exitCode: number }>;
  stop(): void;
  dispose(): void;
  isSupported(): boolean;
  onStatus: ((status: RunnerStatus) => void) | null;
};

export type ScriptWrite = (kind: "stdout" | "stderr", text: string) => void;

/** Code d'un script, lu au moment de l'exécution (éditeur ou bibliothèque) ; sinon le message à afficher. */
export type ScriptLoad = { ok: true; code: string } | { ok: false; stderr: string; exitCode: number };

export type ScriptSource = { lang: ScriptLang; file: string; load(): Promise<ScriptLoad> };

/** Tâche exclusive (exécution, liste de la bibliothèque) : `aborted` après un Ctrl+C reçu avant le lancement. */
export type TaskSignal = { aborted: boolean };

const LANG_NAMES: Record<ScriptLang, string> = { python: "Python", js: "JavaScript" };

const line = (text: string) => (text.endsWith("\n") ? text : `${text}\n`);

/** Sortie gardée pour l'action : juste assez pour que le moteur la tronque (il garde le début). */
const keep = (acc: string, text: string) => (acc.length > MAX_SCRIPT_OUTPUT ? acc : acc + text.slice(0, MAX_SCRIPT_OUTPUT + 1 - acc.length));

/**
 * Scripts du joueur pendant une mission : exécutés dans un worker (`CodeRunner`) contre le réseau simulé
 * de la partie. Chaque exécution est encadrée par `beginScript` / `endScript` — `endScript` est toujours
 * appelé (fin normale, erreur, plantage du worker, Ctrl+C → code 130, démontage) avec les appels déjà
 * faits : l'action `script` est journalisée, sauvegardée et rejouée à la reprise. Au démontage, il est
 * appelé de façon synchrone : à déclarer avant `useRunSync`, dont l'abonnement doit encore exister.
 * Un seul script (ou une seule tâche) à la fois : `busy` bloque la saisie du terminal.
 */
export function useScriptRunner(run: MissionRun, { createRunner }: { createRunner?: () => ScriptRunnerLike } = {}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<RunnerStatus>("idle");
  const [inputPrompt, setInputPrompt] = useState<string | null>(null);
  const runner = useRef<ScriptRunnerLike | null>(null);
  const busyRef = useRef(false);
  const signal = useRef<TaskSignal | null>(null);
  const answerRef = useRef<((value: string) => void) | null>(null);
  const factory = useRef(createRunner);
  /** Fin de l'exécution en cours (`endScript` une seule fois), appelable aussi au démontage. */
  const finishActive = useRef<((exitCode: number) => void) | null>(null);

  useEffect(() => {
    // Effet (jamais au rendu serveur) ; les workers sont détruits quand l'écran de mission est quitté.
    const r = factory.current ? factory.current() : new CodeRunner();
    r.onStatus = setStatus;
    runner.current = r;
    return () => {
      // Écran démonté ou masqué pendant un script : l'action est journalisée tout de suite (code 130),
      // pendant que la sauvegarde automatique écoute encore (ce hook est déclaré avant `useRunSync`).
      finishActive.current?.(EXIT_INTERRUPTED);
      r.dispose();
      if (runner.current === r) runner.current = null;
    };
  }, []);

  /** Lance une tâche si aucune n'est en cours (sinon l'ignore). */
  const exclusive = useCallback(async (task: (signal: TaskSignal) => Promise<void>): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const s: TaskSignal = { aborted: false };
    signal.current = s;
    try {
      await task(s);
    } catch (err) {
      console.error(err);
    } finally {
      busyRef.current = false;
      signal.current = null;
      setBusy(false);
    }
  }, []);

  const execute = useCallback(
    (source: ScriptSource, write: ScriptWrite): Promise<void> =>
      exclusive(async (s) => {
        let loaded: ScriptLoad;
        try {
          loaded = await source.load();
        } catch (err) {
          loaded = { ok: false, stderr: `(CyberLab) lecture du script impossible : ${String(err)}`, exitCode: 1 };
        }
        if (s.aborted) return;
        if (!loaded.ok) {
          write("stderr", line(loaded.stderr));
          return;
        }
        const r = runner.current;
        if (!r) return;
        if (!r.isSupported()) {
          write("stderr", `${LANG_NAMES[source.lang]} n'est pas disponible sur cette page (isolation cross-origin absente).\n`);
          return;
        }
        try {
          run.beginScript(source.lang, source.file);
        } catch (err) {
          write("stderr", line(`(CyberLab) ${err instanceof Error ? err.message : String(err)}`));
          return;
        }
        const out = { stdout: "", stderr: "" };
        let exitCode = 1;
        let ended = false;
        const finish = (code: number) => {
          if (ended) return;
          ended = true;
          finishActive.current = null;
          answerRef.current = null;
          setInputPrompt(null);
          run.endScript({ stdout: out.stdout, stderr: out.stderr, exitCode: code });
        };
        finishActive.current = finish;
        try {
          const result = await r.run({
            lang: source.lang,
            code: loaded.code,
            file: source.file,
            network: (call) => run.netCall(call),
            onStdout: (text) => {
              out.stdout = keep(out.stdout, text);
              write("stdout", text);
            },
            onStderr: (text) => {
              out.stderr = keep(out.stderr, text);
              write("stderr", text);
            },
            onInputRequest: (prompt) =>
              new Promise<string>((resolve) => {
                answerRef.current = resolve;
                setInputPrompt(prompt);
              }),
          });
          exitCode = result.exitCode;
        } catch (err) {
          const text = `Impossible de lancer ${LANG_NAMES[source.lang]} : ${err instanceof Error ? err.message : String(err)}\n`;
          out.stderr = keep(out.stderr, text);
          write("stderr", text);
          exitCode = 1;
        } finally {
          // Sans effet si l'écran a déjà terminé le script (démontage).
          finish(exitCode);
        }
      }),
    [exclusive, run],
  );

  /** Ctrl+C / « Arrêter » : arrête le script en cours, ou annule celui qui n'est pas encore lancé. */
  const stop = useCallback(() => {
    if (signal.current) signal.current.aborted = true;
    runner.current?.stop();
  }, []);

  /** Réponse à un `input()` du script. */
  const answer = useCallback((value: string) => {
    const resolve = answerRef.current;
    answerRef.current = null;
    setInputPrompt(null);
    resolve?.(value);
  }, []);

  return { busy, status, inputPrompt, execute, exclusive, stop, answer };
}

export type ScriptRunner = ReturnType<typeof useScriptRunner>;
