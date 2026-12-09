import { useCallback, useEffect, useRef, useState } from "react";
import { applyCompletion, complete } from "@/engine/shell/complete";
import { MAX_COMMAND_LENGTH } from "@/lib/limits";
import type { MissionRun } from "@/engine/game/missionRun";
import { MAX_TRANSCRIPT_ENTRIES, type TranscriptEntry } from "@/engine/game/runActions";

/** Lignes affichées ; le transcript du moteur garde au moins autant d'entrées (une ligne ou plus chacune). */
export const MAX_TERMINAL_LINES = MAX_TRANSCRIPT_ENTRIES;

export type TerminalLine = { id: number } & (
  | { kind: "prompt"; prompt: string; text: string }
  | { kind: "stdout" | "stderr"; text: string }
);

const cap = (lines: TerminalLine[]) => (lines.length > MAX_TERMINAL_LINES ? lines.slice(-MAX_TERMINAL_LINES) : lines);

function toLines(kind: "stdout" | "stderr", out: string, nextId: () => number): TerminalLine[] {
  if (out === "") return [];
  const body = out.endsWith("\n") ? out.slice(0, -1) : out;
  return body.split("\n").map((text) => ({ id: nextId(), kind, text }));
}

/** Lignes du terminal reconstruites depuis le journal d'une partie (repart de zéro après chaque `clear`). */
export function linesFromTranscript(transcript: readonly TranscriptEntry[]): TerminalLine[] {
  let id = 0;
  const nextId = () => id++;
  let lines: TerminalLine[] = [];
  for (const { prompt, line, output } of transcript) {
    if (output.clear) {
      lines = [];
      continue;
    }
    lines = cap([
      ...lines,
      { id: nextId(), kind: "prompt", prompt, text: line },
      ...toLines("stdout", output.stdout, nextId),
      ...toLines("stderr", output.stderr, nextId),
    ]);
  }
  return lines;
}

export function useTerminal(run: MissionRun) {
  const [lines, setLines] = useState<TerminalLine[]>(() => linesFromTranscript(run.transcript()));
  const [input, setInputState] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [prompt, setPrompt] = useState(() => run.session.prompt());
  // Index dans run.session.history (null = pas de navigation) + brouillon en cours de saisie.
  const histIdx = useRef<number | null>(null);
  const draft = useRef("");
  // Identifiant monotone des lignes : clé React stable même quand le journal est tronqué.
  const lineId = useRef(lines.length > 0 ? lines[lines.length - 1].id + 1 : 0);
  const nextId = useCallback(() => lineId.current++, []);

  // Nouvelle MissionRun (Rejouer) : on réinitialise l'état pendant le rendu.
  const [prevRun, setPrevRun] = useState(run);
  if (prevRun !== run) {
    setPrevRun(run);
    setLines(linesFromTranscript(run.transcript()));
    setInputState("");
    setSuggestions([]);
    setPrompt(run.session.prompt());
  }
  useEffect(() => {
    histIdx.current = null;
    draft.current = "";
  }, [run]);

  const setInput = useCallback((value: string) => {
    histIdx.current = null;
    setSuggestions([]);
    setInputState(value.slice(0, MAX_COMMAND_LENGTH));
  }, []);

  const submit = useCallback(() => {
    const line = input.slice(0, MAX_COMMAND_LENGTH);
    const shownPrompt = run.session.prompt();
    histIdx.current = null;
    setSuggestions([]);
    setInputState("");
    const promptLine: TerminalLine = { id: nextId(), kind: "prompt", prompt: shownPrompt, text: line };
    if (line.trim() === "") {
      setLines((l) => cap([...l, promptLine]));
      return;
    }
    let out: ReturnType<typeof run.execute>;
    try {
      out = run.execute(line);
    } catch (e) {
      console.error(e);
      out = { stdout: "", stderr: "bash: erreur interne du simulateur (CyberLab)", exitCode: 1, clear: false };
    }
    setLines((l) =>
      out.clear
        ? []
        : cap([...l, promptLine, ...toLines("stdout", out.stdout, nextId), ...toLines("stderr", out.stderr, nextId)]),
    );
    setPrompt(run.session.prompt());
  }, [input, run, nextId]);

  const historyUp = useCallback(() => {
    const h = run.session.history;
    if (h.length === 0) return;
    setSuggestions([]);
    if (histIdx.current === null) {
      draft.current = input;
      histIdx.current = h.length - 1;
    } else if (histIdx.current > 0) {
      histIdx.current -= 1;
    }
    setInputState(h[histIdx.current]);
  }, [input, run]);

  const historyDown = useCallback(() => {
    const h = run.session.history;
    if (histIdx.current === null) return;
    setSuggestions([]);
    if (histIdx.current < h.length - 1) {
      histIdx.current += 1;
      setInputState(h[histIdx.current]);
    } else {
      histIdx.current = null;
      setInputState(draft.current);
    }
  }, [run]);

  const completeInput = useCallback(() => {
    const c = complete(run.session, input);
    histIdx.current = null;
    setInputState(c.replacement);
    setSuggestions(c.suggestions);
  }, [input, run]);

  const applySuggestion = useCallback(
    (s: string) => {
      setSuggestions([]);
      histIdx.current = null;
      setInputState(applyCompletion(run.session, input, s));
    },
    [input, run],
  );

  const cancel = useCallback(() => {
    setSuggestions([]);
    histIdx.current = null;
    setLines((l) => cap([...l, { id: nextId(), kind: "prompt", prompt: run.session.prompt(), text: `${input}^C` }]));
    setInputState("");
  }, [input, run, nextId]);

  const clearScreen = useCallback(() => {
    setLines([]);
    setSuggestions([]);
  }, []);

  return {
    lines,
    input,
    setInput,
    prompt,
    suggestions,
    submit,
    historyUp,
    historyDown,
    completeInput,
    applySuggestion,
    cancel,
    clearScreen,
  };
}

export type TerminalApi = ReturnType<typeof useTerminal>;
