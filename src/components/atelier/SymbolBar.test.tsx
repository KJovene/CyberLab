import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SymbolBar } from "./SymbolBar";

afterEach(cleanup);

describe("SymbolBar", () => {
  it("propose les symboles du code et Tab, seulement sur écran tactile", () => {
    render(<SymbolBar onInsert={() => {}} />);
    const bar = screen.getByRole("toolbar", { name: "Symboles de code" });
    expect(bar).toHaveClass("hidden", "coarse:flex");
    const labels = screen.getAllByRole("button").map((b) => b.textContent);
    expect(labels).toEqual(["Tab", "(", ")", "[", "]", "{", "}", ":", "=", "'", '"', "#", "_"]);
  });

  it("insère au pointerdown sans prendre le focus (pointeur principal seulement)", () => {
    const onInsert = vi.fn();
    render(<SymbolBar onInsert={onInsert} />);
    const paren = screen.getByRole("button", { name: "Parenthèse ouvrante" });
    expect(fireEvent.pointerDown(paren, { isPrimary: false, button: 0, pointerId: 2 })).toBe(true);
    expect(onInsert).not.toHaveBeenCalled();
    // `false` : l'événement est annulé (preventDefault) — le focus reste dans l'éditeur.
    expect(fireEvent.pointerDown(paren, { isPrimary: true, button: 0, pointerId: 1 })).toBe(false);
    expect(onInsert).toHaveBeenCalledWith("(");
    // Le clic qui suit le pointerdown n'insère pas une deuxième fois.
    fireEvent.click(paren, { detail: 1 });
    expect(onInsert).toHaveBeenCalledTimes(1);
  });

  it("Tab indente de 4 espaces", () => {
    const onInsert = vi.fn();
    render(<SymbolBar onInsert={onInsert} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Indenter (4 espaces)" }), { isPrimary: true, button: 0 });
    expect(onInsert).toHaveBeenCalledWith("    ");
  });

  it("reste utilisable au clavier (clic sans pointeur)", () => {
    const onInsert = vi.fn();
    render(<SymbolBar onInsert={onInsert} />);
    fireEvent.click(screen.getByRole("button", { name: "Dièse (commentaire)" }), { detail: 0 });
    expect(onInsert).toHaveBeenCalledWith("#");
  });

  it("jeu de touches selon le langage du fichier : HTML, configuration (ini et texte) ; Python et JavaScript gardent le leur", () => {
    const labels = () => screen.getAllByRole("button").map((b) => b.textContent);
    const { rerender } = render(<SymbolBar language="html" onInsert={() => {}} />);
    expect(labels()).toEqual(["Tab", "<", ">", "/", "=", '"', "!"]);
    // Comptes utilisateur:mot de passe, réglages, commentaires, chemins et balises Apache (P6-R4).
    const conf = ["Tab", ":", "=", "#", "/", "<", ">", "-", "!"];
    rerender(<SymbolBar language="ini" onInsert={() => {}} />);
    expect(labels()).toEqual(conf);
    rerender(<SymbolBar language="text" onInsert={() => {}} />);
    expect(labels()).toEqual(conf);
    const code = ["Tab", "(", ")", "[", "]", "{", "}", ":", "=", "'", '"', "#", "_"];
    rerender(<SymbolBar language="js" onInsert={() => {}} />);
    expect(labels()).toEqual(code);
    rerender(<SymbolBar language="python" onInsert={() => {}} />);
    expect(labels()).toEqual(code);
  });

  it("chaque touche a un nom accessible", () => {
    for (const language of ["html", "ini", "python"] as const) {
      const { unmount } = render(<SymbolBar language={language} onInsert={() => {}} />);
      for (const b of screen.getAllByRole("button")) expect(b.getAttribute("aria-label")).toBeTruthy();
      unmount();
    }
  });
});
