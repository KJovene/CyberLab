import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appendOutput,
  EMPTY_OUTPUT,
  MAX_OUTPUT_CHARS,
  MAX_OUTPUT_LINES,
  OutputPanel,
  type OutputState,
} from "./OutputPanel";

afterEach(cleanup);

const texts = (s: OutputState) => s.lines.map((l) => l.text);

describe("appendOutput", () => {
  it("découpe en lignes et prolonge la ligne ouverte du même flux", () => {
    let s = appendOutput(EMPTY_OUTPUT, "out", "Bonjour");
    s = appendOutput(s, "out", " tout le monde\nsuite\n");
    expect(texts(s)).toEqual(["Bonjour tout le monde", "suite"]);
    expect(s.lines.every((l) => !l.open)).toBe(true);
  });

  it("ne mélange pas stdout et stderr sur une même ligne", () => {
    let s = appendOutput(EMPTY_OUTPUT, "out", "a");
    s = appendOutput(s, "err", "Traceback\n");
    expect(s.lines.map((l) => [l.kind, l.text])).toEqual([
      ["out", "a"],
      ["err", "Traceback"],
    ]);
  });

  it(`garde les ${MAX_OUTPUT_LINES} dernières lignes et compte les lignes masquées`, () => {
    const flood = Array.from({ length: MAX_OUTPUT_LINES + 500 }, (_, i) => `ligne ${i}`).join("\n") + "\n";
    const s = appendOutput(EMPTY_OUTPUT, "out", flood);
    expect(s.lines).toHaveLength(MAX_OUTPUT_LINES);
    expect(s.lines[0].text).toBe("ligne 500");
    expect(s.dropped).toBe(500);
    // Identifiants stables : la ligne n garde son id quand des lignes plus anciennes sont retirées.
    expect(s.lines[0].id).toBe(500);
  });

  it(`borne le texte affiché à ${MAX_OUTPUT_CHARS} caractères, même sur une seule ligne`, () => {
    let s = appendOutput(EMPTY_OUTPUT, "out", "x".repeat(MAX_OUTPUT_CHARS + 10));
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0].text.length).toBe(MAX_OUTPUT_CHARS);
    s = appendOutput(s, "out", "y".repeat(100));
    expect(s.lines[0].text.length).toBe(MAX_OUTPUT_CHARS);
    expect(s.lines[0].text.endsWith("y".repeat(100))).toBe(true);
    expect(s.truncated).toBe(true);
  });

  it("borne le total sur plusieurs lignes", () => {
    const line = "z".repeat(1000) + "\n";
    const s = appendOutput(EMPTY_OUTPUT, "out", line.repeat(400));
    const total = s.lines.reduce((n, l) => n + l.text.length, 0);
    expect(total).toBeLessThanOrEqual(MAX_OUTPUT_CHARS);
    expect(s.dropped).toBeGreaterThan(0);
  });
});

describe("OutputPanel", () => {
  it("affiche la sortie, stderr marquée comme erreur", () => {
    let s = appendOutput(EMPTY_OUTPUT, "out", "[1, 2, 3]\n");
    s = appendOutput(s, "err", "NameError: x\n");
    render(<OutputPanel lines={s.lines} pendingPrompt={null} onSubmitInput={() => {}} />);
    const log = screen.getByRole("log", { name: "Sortie" });
    expect(log).toHaveTextContent("[1, 2, 3]");
    expect(screen.getByText("NameError: x")).toHaveClass("text-alerte");
  });

  it("signale les lignes masquées", () => {
    const flood = Array.from({ length: MAX_OUTPUT_LINES + 3 }, (_, i) => String(i)).join("\n") + "\n";
    const s = appendOutput(EMPTY_OUTPUT, "out", flood);
    render(<OutputPanel lines={s.lines} dropped={s.dropped} pendingPrompt={null} onSubmitInput={() => {}} />);
    expect(screen.getByText(/3 lignes plus anciennes masquées/)).toBeInTheDocument();
  });

  it("demande une saisie en ligne et l'envoie avec Entrée", async () => {
    const user = userEvent.setup();
    const onSubmitInput = vi.fn();
    const s = appendOutput(EMPTY_OUTPUT, "out", "Bonjour\n");
    render(<OutputPanel lines={s.lines} pendingPrompt="Nom ? " onSubmitInput={onSubmitInput} />);
    const field = screen.getByLabelText("Saisie demandée : Nom ?");
    expect(field).toHaveFocus();
    await user.type(field, "Kevin{Enter}");
    expect(onSubmitInput).toHaveBeenCalledWith("Kevin");
  });

  it("sans saisie en attente, aucun champ", () => {
    render(<OutputPanel lines={[]} pendingPrompt={null} onSubmitInput={() => {}} />);
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
