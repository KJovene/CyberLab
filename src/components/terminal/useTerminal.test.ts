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

  it("suit l'ordre des chunks (erreurs entre deux sorties)", () => {
    const e: TranscriptEntry = {
      prompt: "agent@lab:~$",
      line: "ls a; ls nope; ls b",
      output: {
        stdout: "1\n2\n",
        stderr: "ls: nope",
        exitCode: 0,
        clear: false,
        chunks: [
          { stream: "stdout", text: "1\n" },
          { stream: "stderr", text: "ls: nope" },
          { stream: "stdout", text: "2\n" },
        ],
      },
    };
    expect(linesFromTranscript([e]).map((l) => [l.kind, l.text])).toEqual([
      ["prompt", "ls a; ls nope; ls b"],
      ["stdout", "1"],
      ["stderr", "ls: nope"],
      ["stdout", "2"],
    ]);
  });

  it("clear suivi d'une sortie dans la même ligne : seule la suite reste, sans invite", () => {
    const cleared: TranscriptEntry = {
      prompt: "agent@lab:~$",
      line: "clear; pwd",
      output: { stdout: "/home\n", stderr: "", exitCode: 0, clear: true, chunks: [{ stream: "stdout", text: "/home\n" }] },
    };
    const lines = linesFromTranscript([entry("ls", "a\n"), cleared, entry("whoami", "agent\n")]);
    expect(lines.map((l) => [l.kind, l.text])).toEqual([
      ["stdout", "/home"],
      ["prompt", "whoami"],
      ["stdout", "agent"],
    ]);
  });

  it("applique MAX_TERMINAL_LINES", () => {
    const big = Array.from({ length: MAX_TERMINAL_LINES + 50 }, (_, i) => `l${i}`).join("\n");
    const lines = linesFromTranscript([entry("cat x", big)]);
    expect(lines).toHaveLength(MAX_TERMINAL_LINES);
    expect(lines.at(-1)?.text).toBe(`l${MAX_TERMINAL_LINES + 49}`);
  });
});
