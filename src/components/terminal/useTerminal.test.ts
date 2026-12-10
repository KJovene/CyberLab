import { describe, expect, it } from "vitest";
import type { TranscriptEntry } from "@/engine/game/runActions";
import { linesFromTranscript, MAX_TERMINAL_LINES } from "./useTerminal";

const entry = (line: string, stdout = "", clear = false): TranscriptEntry => ({
  prompt: "agent@lab:~$",
  line,
  output: { stdout, stderr: "", exitCode: 0, clear },
});

describe("linesFromTranscript", () => {
  it("reconstruit prompt puis sortie, avec des identifiants uniques", () => {
    const lines = linesFromTranscript([entry("ls", "a\nb\n")]);
    expect(lines.map((l) => [l.kind, l.text])).toEqual([
      ["prompt", "ls"],
      ["stdout", "a"],
      ["stdout", "b"],
    ]);
    expect(new Set(lines.map((l) => l.id)).size).toBe(3);
  });

  it("repart de zéro après une entrée clear", () => {
    const lines = linesFromTranscript([entry("ls", "a\n"), entry("clear", "", true), entry("pwd", "/home\n")]);
    expect(lines.map((l) => l.text)).toEqual(["pwd", "/home"]);
  });

  it("applique MAX_TERMINAL_LINES", () => {
    const big = Array.from({ length: MAX_TERMINAL_LINES + 50 }, (_, i) => `l${i}`).join("\n");
    const lines = linesFromTranscript([entry("cat x", big)]);
    expect(lines).toHaveLength(MAX_TERMINAL_LINES);
    expect(lines.at(-1)?.text).toBe(`l${MAX_TERMINAL_LINES + 49}`);
  });
});
