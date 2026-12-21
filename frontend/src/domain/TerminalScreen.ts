import type { ExecOutput, OutputChunk, TranscriptEntry } from "./generated";

/** Lignes affichées au plus : les plus anciennes partent. */
export const MAX_TERMINAL_LINES = 2000;

/** Ligne affichée ; `id` ne change pas tant qu'elle reste à l'écran. */
export type TerminalLine = { readonly id: number; readonly text: string } & (
  | { readonly kind: "prompt"; readonly prompt: string }
  | { readonly kind: "stdout" | "stderr" }
);

type NewLine = TerminalLine extends infer Line ? (Line extends TerminalLine ? Omit<Line, "id"> : never) : never;

/** Morceaux d'une sortie dans l'ordre d'affichage ; à défaut, la sortie puis les erreurs. */
function chunksOf(output: ExecOutput): readonly OutputChunk[] {
  return (
    output.chunks ?? [
      { stream: "stdout", text: output.stdout },
      { stream: "stderr", text: output.stderr },
    ]
  );
}

function linesOf(output: ExecOutput): NewLine[] {
  return chunksOf(output)
    .filter((chunk) => chunk.text !== "")
    .flatMap(({ stream, text }) =>
      text
        .replace(/\n$/, "")
        .split("\n")
        .map((line) => ({ kind: stream, text: line })),
    );
}

/** Contenu de l'écran du terminal. Immuable : chaque ajout renvoie un nouvel écran. */
export class TerminalScreen {
  static readonly EMPTY = new TerminalScreen([], 0);

  readonly lines: readonly TerminalLine[];
  readonly #nextId: number;

  private constructor(lines: readonly TerminalLine[], nextId: number) {
    this.lines = lines;
    this.#nextId = nextId;
  }

  /** Écran d'une partie reprise. */
  static fromTranscript(entries: readonly TranscriptEntry[]): TerminalScreen {
    return entries.reduce((screen, entry) => screen.withEntry(entry), TerminalScreen.EMPTY);
  }

  /** Ligne exécutée et sa sortie. `clear` efface tout ce qui précède, la ligne comprise. */
  withEntry({ prompt, line, output }: TranscriptEntry): TerminalScreen {
    const start = output.clear ? this.cleared() : this.withPrompt(prompt, line);
    return start.#with(linesOf(output));
  }

  /** Ligne affichée après l'invite, sans sortie. */
  withPrompt(prompt: string, text: string): TerminalScreen {
    return this.#with([{ kind: "prompt", prompt, text }]);
  }

  cleared(): TerminalScreen {
    return new TerminalScreen([], this.#nextId);
  }

  #with(added: readonly NewLine[]): TerminalScreen {
    const lines = added.map((line, index) => ({ ...line, id: this.#nextId + index }));
    return new TerminalScreen([...this.lines, ...lines].slice(-MAX_TERMINAL_LINES), this.#nextId + added.length);
  }
}
