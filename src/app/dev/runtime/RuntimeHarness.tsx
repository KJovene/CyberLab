"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { MissionRun } from "@/engine/game/missionRun";
import { initiation } from "@/missions/00-initiation/mission";
import { CodeRunner, isCodeRunnerSupported, type RunnerStatus } from "@/runtime/CodeRunner";
import type { Lang } from "@/runtime/protocol";

const subscribeNothing = () => () => {};

const STATUS_TEXT: Record<RunnerStatus, string> = {
  idle: "Prêt.",
  loading: "Chargement…",
  running: "Exécution en cours…",
};

/** Banc d'essai minimal de `CodeRunner` (page /dev/runtime, e2e). */
export function RuntimeHarness() {
  const runnerRef = useRef<CodeRunner | null>(null);
  const inputRef = useRef<((value: string) => void) | null>(null);
  /** `null` au rendu serveur et avant l'hydratation. */
  const supported = useSyncExternalStore(subscribeNothing, isCodeRunnerSupported, () => null);
  const [lang, setLang] = useState<Lang>("python");
  const [code, setCode] = useState("print(sum(range(10)))");
  const [output, setOutput] = useState("");
  const [status, setStatus] = useState<RunnerStatus>("idle");
  const [exitCode, setExitCode] = useState<number | null>(null);
  /** Nombre d'exécutions terminées (les tests e2e attendent la suivante). */
  const [finished, setFinished] = useState(0);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  /** Réseau de la mission « initiation » (test) au lieu de l'Atelier hors réseau. */
  const [missionNet, setMissionNet] = useState(false);

  useEffect(() => {
    // Effet (pas de rendu serveur) ; détruit quand la page est masquée ou quittée.
    const runner = new CodeRunner();
    runner.onStatus = setStatus;
    runnerRef.current = runner;
    return () => {
      runner.dispose();
      runnerRef.current = null;
    };
  }, []);

  async function run() {
    const runner = runnerRef.current;
    if (!runner) return;
    setOutput("");
    setExitCode(null);
    const append = (text: string) => setOutput((o) => o + text);
    const file = lang === "python" ? "main.py" : "main.js";
    const mission = missionNet ? new MissionRun(initiation, { startedAt: new Date() }) : null;
    mission?.beginScript(lang, file);
    const { exitCode } = await runner.run({
      lang,
      code,
      file,
      network: mission ? (call) => mission.netCall(call) : null,
      onStdout: append,
      onStderr: append,
      onInputRequest: (p) =>
        new Promise<string>((resolve) => {
          inputRef.current = resolve;
          setAnswer("");
          setPrompt(p);
        }),
    });
    mission?.endScript({ stdout: "", stderr: "", exitCode });
    inputRef.current = null;
    setPrompt(null);
    setExitCode(exitCode);
    setFinished((n) => n + 1);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    inputRef.current?.(answer);
    inputRef.current = null;
    setPrompt(null);
  }

  const busy = status !== "idle";

  return (
    <div className="grid gap-4">
      <p className="text-sm text-brume" data-testid="isolation">
        crossOriginIsolated : {supported === null ? "…" : String(supported)}
      </p>
      <label className="grid gap-1">
        <span className="text-brume">Langage</span>
        <select
          value={lang}
          onChange={(e) => setLang(e.target.value as Lang)}
          className="min-h-11 rounded-control border border-trait bg-ardoise px-3 text-base text-papier"
        >
          <option value="python">Python</option>
          <option value="js">JavaScript</option>
        </select>
      </label>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control px-1 hover:bg-trait/20">
        <input type="checkbox" checked={missionNet} onChange={(e) => setMissionNet(e.target.checked)} className="size-5 cursor-pointer" />
        <span className="text-brume">Réseau de la mission (initiation)</span>
      </label>
      <label className="grid gap-1">
        <span className="text-brume">Code</span>
        <textarea
          value={code}
          onChange={(e) => setCode(e.target.value)}
          rows={8}
          spellCheck={false}
          className="rounded-control border border-trait bg-ardoise p-3 font-mono text-base text-papier"
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={run} disabled={supported === null || busy}>
          Exécuter
        </Button>
        <Button variant="danger" onClick={() => runnerRef.current?.stop()} disabled={!busy}>
          Arrêter
        </Button>
        <span role="status" className="text-brume" data-finished={finished}>
          {status === "loading" && lang === "python" ? "Chargement de Python…" : STATUS_TEXT[status]}
          {!busy && exitCode !== null ? ` Code de sortie : ${exitCode}` : null}
        </span>
      </div>
      {prompt !== null ? (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1">
            <span className="text-brume">Saisie demandée : {prompt}</span>
            <input
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              autoFocus
              className="min-h-11 rounded-control border border-trait bg-ardoise px-3 font-mono text-base text-papier"
            />
          </label>
          <Button type="submit">Envoyer</Button>
        </form>
      ) : null}
      <pre
        aria-label="Sortie"
        data-testid="output"
        className="min-h-24 overflow-auto rounded-panel border border-trait bg-encre p-3 font-mono text-base whitespace-pre-wrap text-papier"
      >
        {output}
      </pre>
    </div>
  );
}
