import { describe, expect, it } from "vitest";
import type { ExecOutput } from "./generated";
import { MAX_TERMINAL_LINES, TerminalScreen } from "./TerminalScreen";

const output = (fields: Partial<ExecOutput> = {}): ExecOutput => ({ stdout: "", stderr: "", exitCode: 0, clear: false, ...fields });
const entry = (line: string, fields?: Partial<ExecOutput>) => ({ prompt: "$ ", line, output: output(fields) });
const shown = (screen: TerminalScreen) => screen.lines.map((l) => (l.kind === "prompt" ? `${l.prompt}${l.text}` : `${l.kind}:${l.text}`));

describe("TerminalScreen", () => {
  it("affiche la ligne tapée puis la sortie et les erreurs, ligne vide comprise", () => {
    const screen = TerminalScreen.EMPTY.withEntry(entry("cat a", { stdout: "un\n\ndeux\n", stderr: "oups" }));
    expect(shown(screen)).toEqual(["$ cat a", "stdout:un", "stdout:", "stdout:deux", "stderr:oups"]);
  });

  it("suit l'ordre des morceaux quand le moteur le donne", () => {
    const chunks = [
      { stream: "stderr", text: "absent\n" },
      { stream: "stdout", text: "recrue\n" },
    ] as const;
    const screen = TerminalScreen.EMPTY.withEntry(entry("x", { stdout: "recrue\n", stderr: "absent\n", chunks: [...chunks] }));
    expect(shown(screen)).toEqual(["$ x", "stderr:absent", "stdout:recrue"]);
  });

  it("clear efface ce qui précède, et garde ce qui suit l'effacement", () => {
    const screen = TerminalScreen.fromTranscript([entry("whoami", { stdout: "recrue\n" }), entry("clear; pwd", { clear: true, stdout: "/home/recrue\n" })]);
    expect(shown(screen)).toEqual(["stdout:/home/recrue"]);
  });

  it("garde les dernières lignes, avec des identifiants stables et uniques", () => {
    const text = Array.from({ length: 2100 }, (_, i) => `ligne ${i + 1}\n`).join("");
    const before = TerminalScreen.EMPTY.withPrompt("$ ", "avant");
    const screen = before.withEntry(entry("ls", { stdout: text }));
    expect(screen.lines).toHaveLength(MAX_TERMINAL_LINES);
    expect(screen.lines[0]?.text).toBe("ligne 101");
    expect(new Set(screen.lines.map((l) => l.id)).size).toBe(MAX_TERMINAL_LINES);
    expect(before.lines.map((l) => l.text)).toEqual(["avant"]);
    expect(screen.cleared().withPrompt("$ ", "").lines[0]?.id).toBeGreaterThan(screen.lines.at(-1)?.id ?? Infinity);
  });
});
