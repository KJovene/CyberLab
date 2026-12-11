import { useCallback, useEffect, useRef, useState } from "react";
import { applyCompletion, complete } from "@/engine/shell/complete";
import { expandHistory } from "@/engine/shell/expand";
import { outputChunks, type ExecOutput } from "@/engine/shell/session";
import { MAX_COMMAND_LENGTH } from "@/lib/limits";
import type { MissionRun } from "@/engine/game/missionRun";
import { MAX_TRANSCRIPT_ENTRIES, type TranscriptEntry } from "@/engine/game/runActions";

/** Lignes affichées ; le transcript du moteur garde au moins autant d'entrées (une ligne ou plus chacune). */
export const MAX_TERMINAL_LINES = MAX_TRANSCRIPT_ENTRIES;

export type TerminalLine = { id: number } & (
  | { kind: "prompt"; prompt: string; text: string }
  /**
   * `open` : ligne pas encore terminée (sortie d'un script reçue par morceaux) ; `clipped` : ligne
   * coupée à `MAX_LINE_CHARS` (la suite, jusqu'au prochain retour à la ligne, n'est pas affichée).
   */
  | { kind: "stdout" | "stderr"; text: string; open?: true; clipped?: true }
);

export type OutputStream = "stdout" | "stderr";

/**
 * Options du terminal de mission (scripts) :
 * - `intercept` : ligne prise en charge par l'interface plutôt que par le moteur ; renvoie l'action à
 *   lancer une fois la ligne d'invite affichée (la sortie arrive ensuite par `write`), ou `null` ;
 * - `busy` : un script s'exécute, la saisie est bloquée sauf Ctrl+C (`onInterrupt`) ;
 * - `inputPrompt` : le script attend une saisie (`input()`) ; Entrée l'envoie à `onInput` ;
 * - `beforeLine` : appelé juste avant qu'une ligne du shell s'exécute (hors programme interactif) :
 *   l'onglet Code y copie dans la machine un script bash modifié mais pas encore enregistré.
 */
export type TerminalOptions = {
  intercept?: (line: string) => (() => void) | null;
  beforeLine?: () => void;
  busy?: boolean;
  inputPrompt?: string | null;
  onInput?: (value: string) => void;
  onInterrupt?: () => void;
};

const cap = (lines: TerminalLine[]) => (lines.length > MAX_TERMINAL_LINES ? lines.slice(-MAX_TERMINAL_LINES) : lines);

function toLines(kind: "stdout" | "stderr", out: string, nextId: () => number): TerminalLine[] {
  if (out === "") return [];
  const body = out.endsWith("\n") ? out.slice(0, -1) : out;
  return body.split("\n").map((text) => ({ id: nextId(), kind, text }));
}

/** Lignes d'une sortie du shell, dans l'ordre où les commandes les ont produites. */
function outputLines(out: ExecOutput, nextId: () => number): TerminalLine[] {
  return outputChunks(out).flatMap((c) => toLines(c.stream, c.text, nextId));
}

/** Longueur affichée d'une ligne de sortie de script (au-delà : coupée, avec `LINE_TRUNCATED`). */
export const MAX_LINE_CHARS = 10_000;
export const LINE_TRUNCATED = " [ligne tronquée]";
/** Caractères affichés au plus par le terminal quand un script écrit : les lignes les plus anciennes partent. */
export const MAX_TERMINAL_CHARS = 200_000;

const clip = (text: string): { text: string; clipped?: true } =>
  text.length > MAX_LINE_CHARS ? { text: text.slice(0, MAX_LINE_CHARS) + LINE_TRUNCATED, clipped: true } : { text };

/** Retire les lignes les plus anciennes tant que le texte affiché dépasse `MAX_TERMINAL_CHARS`. */
function capChars(lines: TerminalLine[]): TerminalLine[] {
  let total = 0;
  for (const l of lines) total += l.text.length;
  let drop = 0;
  while (total > MAX_TERMINAL_CHARS && drop < lines.length - 1) total -= lines[drop++].text.length;
  return drop > 0 ? lines.slice(drop) : lines;
}

/**
 * Ajoute une sortie reçue par morceaux : le premier morceau complète la dernière ligne si elle est restée
 * ouverte sur le même flux ; une fin sans retour à la ligne laisse la dernière ligne ouverte. Taille bornée
 * (un script qui écrit sans fin ne fige pas la page) : lignes coupées à `MAX_LINE_CHARS`, total à
 * `MAX_TERMINAL_CHARS`.
 */
function appendStream(lines: TerminalLine[], kind: OutputStream, text: string, nextId: () => number): TerminalLine[] {
  const out = [...lines];
  const parts = text.split("\n");
  let start = 0;
  const last = out[out.length - 1];
  if (last && last.kind !== "prompt" && last.kind === kind && last.open) {
    const merged = last.clipped ? { text: last.text, clipped: true as const } : clip(last.text + parts[0]);
    out[out.length - 1] = parts.length === 1 ? { id: last.id, kind, ...merged, open: true } : { id: last.id, kind, ...merged };
    start = 1;
  }
  for (let i = start; i < parts.length; i++) {
    const isLast = i === parts.length - 1;
    if (isLast && parts[i] === "") break;
    out.push(isLast ? { id: nextId(), kind, ...clip(parts[i]), open: true } : { id: nextId(), kind, ...clip(parts[i]) });
  }
  return capChars(out);
}

/** Lignes du terminal reconstruites depuis le journal d'une partie (repart de zéro après chaque `clear`). */
export function linesFromTranscript(transcript: readonly TranscriptEntry[]): TerminalLine[] {
  let id = 0;
  const nextId = () => id++;
  let lines: TerminalLine[] = [];
  for (const { prompt, line, output } of transcript) {
    // `clear` : l'écran repart de zéro, avec ce qui suit l'effacement sur la même ligne (`clear; ls`).
    lines = output.clear
      ? cap(outputLines(output, nextId))
      : cap([...lines, { id: nextId(), kind: "prompt", prompt, text: line }, ...outputLines(output, nextId)]);
  }
  return lines;
}

export function useTerminal(run: MissionRun, options: TerminalOptions = {}) {
  const busy = options.busy ?? false;
  const awaitingInput = busy && options.inputPrompt != null;
  // Dernières options, lues par les rappels (pas besoin de les recréer à chaque rendu).
  const opts = useRef(options);
  useEffect(() => {
    opts.current = options;
  });
  const [lines, setLines] = useState<TerminalLine[]>(() => linesFromTranscript(run.transcript()));
  const [input, setInputState] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [prompt, setPrompt] = useState(() => run.session.prompt());
  // Saisie masquée (mot de passe demandé par un programme interactif comme ssh).
  const [masked, setMasked] = useState(() => run.session.inputMasked());
  // Un programme interactif attend une réponse (l'invite est la sienne).
  const [inMode, setInMode] = useState(() => run.session.inMode());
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
    setMasked(run.session.inputMasked());
    setInMode(run.session.inMode());
  }
  useEffect(() => {
    histIdx.current = null;
    draft.current = "";
  }, [run]);

  const setInput = useCallback((value: string) => {
    // Pendant un script, seule la réponse à un input() se tape.
    if (opts.current.busy && opts.current.inputPrompt == null) return;
    histIdx.current = null;
    setSuggestions([]);
    setInputState(value.slice(0, MAX_COMMAND_LENGTH));
  }, []);

  /** Exécute `line` par le moteur et affiche l'invite (`promptLine`, déjà affichée si `null`) puis la sortie. */
  const executeShown = useCallback(
    (line: string, promptLine: TerminalLine | null) => {
      let out: ReturnType<typeof run.execute>;
      try {
        out = run.execute(line);
      } catch (e) {
        console.error(e);
        out = { stdout: "", stderr: "bash: erreur interne du simulateur (CyberLab)", exitCode: 1, clear: false };
      }
      setLines((l) => (out.clear ? cap(outputLines(out, nextId)) : cap([...l, ...(promptLine ? [promptLine] : []), ...outputLines(out, nextId)])));
      setPrompt(run.session.prompt());
      setMasked(run.session.inputMasked());
      setInMode(run.session.inMode());
    },
    [run, nextId],
  );

  const submit = useCallback(() => {
    const { busy: running, inputPrompt, onInput, intercept } = opts.current;
    if (running) {
      // Réponse à input() (l'interpréteur la réécrit dans la sortie, après l'invite du script).
      if (inputPrompt != null) {
        setInputState("");
        onInput?.(input);
      }
      return;
    }
    const line = input.slice(0, MAX_COMMAND_LENGTH);
    const shownPrompt = run.session.prompt();
    // Un programme interactif (ssh…) lit la ligne : même vide, et jamais interceptée par l'interface.
    const inMode = run.session.inMode();
    histIdx.current = null;
    setSuggestions([]);
    setInputState("");
    // Saisie masquée : rien n'est affiché après l'invite, comme dans un vrai terminal.
    const promptLine: TerminalLine = { id: nextId(), kind: "prompt", prompt: shownPrompt, text: run.session.inputMasked() ? "" : line };
    if (line.trim() === "" && !inMode) {
      setLines((l) => cap([...l, promptLine]));
      return;
    }
    // `!!`/`!n` qui redonne une ligne prise en charge par l'interface (python x.py, ls ~/scripts) : même
    // chemin que si elle avait été tapée, après l'affichage de la ligne développée (comme bash). Sinon
    // (pas de développement, ou erreur), le moteur s'en charge.
    const expanded = inMode || !intercept ? null : expandHistory(line, run.session.history);
    const target = expanded?.ok && expanded.changed ? expanded.line : line;
    if (!inMode) opts.current.beforeLine?.();
    const handler = inMode ? null : (intercept?.(target) ?? null);
    if (handler) {
      // Pris en charge par l'interface (script) : pas d'action `cmd` ; l'historique garde la ligne (développée).
      run.session.history.push(target);
      const echo: TerminalLine[] = target === line ? [] : [{ id: nextId(), kind: "stderr", text: target }];
      setLines((l) => cap([...l, promptLine, ...echo]));
      handler();
      return;
    }
    executeShown(line, promptLine);
  }, [input, run, nextId, executeShown]);

  /**
   * Ligne exécutée comme si elle avait été tapée (« Exécuter » d'un script bash de l'onglet Code : `bash
   * ~/scripts/…`) : action `cmd` journalisée, historique, invite et sortie. Sans effet pendant un script ou
   * un programme interactif (la ligne serait lue comme une réponse).
   */
  const runLine = useCallback(
    (line: string) => {
      if (opts.current.busy || run.session.inMode()) return;
      const promptLine: TerminalLine = { id: nextId(), kind: "prompt", prompt: run.session.prompt(), text: line };
      opts.current.beforeLine?.();
      executeShown(line, promptLine);
    },
    [run, nextId, executeShown],
  );

  const historyUp = useCallback(() => {
    if (opts.current.busy || run.session.inMode()) return;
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
    if (opts.current.busy || run.session.inMode()) return;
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
    if (opts.current.busy || run.session.inMode()) return;
    const c = complete(run.session, input);
    histIdx.current = null;
    setInputState(c.replacement);
    setSuggestions(c.suggestions);
  }, [input, run]);

  const applySuggestion = useCallback(
    (s: string) => {
      if (opts.current.busy || run.session.inMode()) return;
      setSuggestions([]);
      histIdx.current = null;
      setInputState(applyCompletion(run.session, input, s));
    },
    [input, run],
  );

  /** Sortie d'un script, reçue par morceaux. */
  const write = useCallback(
    (kind: OutputStream, text: string) => {
      if (text !== "") setLines((l) => cap(appendStream(l, kind, text, nextId)));
    },
    [nextId],
  );

  /** Ligne d'invite affichée sans exécuter de commande (script lancé depuis l'onglet Code). */
  const echo = useCallback(
    (text: string) => {
      setLines((l) => cap([...l, { id: nextId(), kind: "prompt", prompt: run.session.prompt(), text }]));
    },
    [run, nextId],
  );

  const cancel = useCallback(() => {
    setSuggestions([]);
    histIdx.current = null;
    if (opts.current.busy) {
      // Ctrl+C pendant un script : l'arrête (« ^C » là où en est la sortie, comme un vrai terminal).
      setInputState("");
      write("stdout", `${opts.current.inputPrompt != null ? input : ""}^C\n`);
      opts.current.onInterrupt?.();
      return;
    }
    const shownPrompt = run.session.prompt();
    if (run.session.inMode()) {
      // Programme interactif (ssh…) : Ctrl+C l'interrompt (action journalisée), retour à l'invite du shell.
      const typed = run.session.inputMasked() ? "" : input;
      let out: ReturnType<typeof run.interrupt>;
      try {
        out = run.interrupt();
      } catch (e) {
        console.error(e);
        out = { stdout: "", stderr: "bash: erreur interne du simulateur (CyberLab)", exitCode: 1, clear: false };
      }
      setLines((l) =>
        cap([
          ...l,
          { id: nextId(), kind: "prompt", prompt: shownPrompt, text: `${typed}^C` },
          ...outputLines(out, nextId),
        ]),
      );
      setInputState("");
      setPrompt(run.session.prompt());
      setMasked(run.session.inputMasked());
      setInMode(run.session.inMode());
      return;
    }
    setLines((l) => cap([...l, { id: nextId(), kind: "prompt", prompt: shownPrompt, text: `${input}^C` }]));
    setInputState("");
  }, [input, run, nextId, write]);

  const clearScreen = useCallback(() => {
    setLines([]);
    setSuggestions([]);
  }, []);

  /**
   * Ligne prise en charge par l'interface (`intercept`, invite déjà affichée) puis rendue au moteur : la
   * copie d'un script bash de la bibliothèque faite, elle s'exécute comme tapée (action `cmd`), sans
   * doublon dans l'historique.
   */
  const resume = useCallback(
    (line: string) => {
      const h = run.session.history;
      if (h[h.length - 1] === line) h.pop();
      executeShown(line, null);
    },
    [run, executeShown],
  );

  return {
    lines,
    input,
    setInput,
    /** Invite affichée devant le champ : celle du shell, celle d'un input() du script, rien pendant un script. */
    prompt: busy ? (options.inputPrompt ?? "") : prompt,
    /** Saisie masquée (champ `type="password"`). */
    masked: !busy && masked,
    /** Un programme interactif (ssh…) attend une réponse à son invite. */
    inMode: !busy && inMode,
    busy,
    awaitingInput,
    write,
    echo,
    runLine,
    resume,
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
