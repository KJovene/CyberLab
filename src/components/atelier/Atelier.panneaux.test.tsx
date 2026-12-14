import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STORAGE_PREFIX } from "@/components/ui/panelLayout";
import { Atelier } from "./Atelier";

class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** Écran de `rem` × 16 px de large (`matchMedia` simulé ; jsdom n'en a pas). */
function screenWidth(rem: number) {
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = Number(/min-width:\s*([\d.]+)rem/.exec(query)?.[1] ?? Number.NaN);
    return { matches: rem >= min, media: query, addEventListener() {}, removeEventListener() {} };
  });
  vi.stubGlobal("ResizeObserver", NoResizeObserver);
}

const FILES = "Redimensionner la bibliothèque";
const OUTPUT = "Redimensionner la sortie";

beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {}))));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("Atelier : sections redimensionnables", () => {
  it("sous `lg` : onglets Fichiers / Code / Sortie, aucune poignée", () => {
    screenWidth(50);
    render(<Atelier />);
    expect(screen.getByRole("tablist", { name: "Sections de l'Atelier" })).toBeInTheDocument();
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  it("sans matchMedia (rendu serveur) : mise en page en CSS, sans poignée", () => {
    render(<Atelier />);
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  it("`lg` : fichiers | (code au-dessus de la sortie)", () => {
    screenWidth(70);
    render(<Atelier />);
    expect(document.getElementById("panneaux-atelier-lg")).not.toBeNull();
    // Fichiers à gauche (barre verticale), sortie en bas (barre horizontale).
    expect(screen.getByRole("separator", { name: FILES })).toHaveAttribute("aria-orientation", "vertical");
    expect(screen.getByRole("separator", { name: OUTPUT })).toHaveAttribute("aria-orientation", "horizontal");
    expect(document.getElementById("panneau-fichiers")).toContainElement(screen.getByRole("complementary", { name: "Bibliothèque" }));
    expect(document.getElementById("panneau-code")).toContainElement(screen.getByRole("region", { name: "Éditeur" }));
    expect(document.getElementById("panneau-sortie")).toContainElement(screen.getByRole("region", { name: "Sortie" }));
  });

  it("`xl` : fichiers | code | sortie à droite, avec son propre identifiant de sauvegarde", () => {
    screenWidth(85);
    render(<Atelier />);
    expect(document.getElementById("panneaux-atelier-xl")).not.toBeNull();
    expect(document.getElementById("panneaux-atelier-lg")).toBeNull();
    expect(screen.getByRole("separator", { name: FILES })).toHaveAttribute("aria-orientation", "vertical");
    expect(screen.getByRole("separator", { name: OUTPUT })).toHaveAttribute("aria-orientation", "vertical");
  });

  it("chaque poignée oublie seulement les tailles de son groupe, dans sa disposition", async () => {
    localStorage.setItem(
      `${STORAGE_PREFIX}atelier-xl`,
      JSON.stringify({ "panneau-fichiers": 30, "panneau-travail": 70, "panneau-code": 50, "panneau-sortie": 50 }),
    );
    localStorage.setItem(`${STORAGE_PREFIX}atelier-lg`, JSON.stringify({ "panneau-fichiers": 25, "panneau-travail": 75 }));
    screenWidth(85);
    const user = userEvent.setup();
    render(<Atelier />);
    await user.dblClick(screen.getByRole("separator", { name: OUTPUT }));
    expect(JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}atelier-xl`)!)).toEqual({ "panneau-fichiers": 30, "panneau-travail": 70 });
    await user.dblClick(screen.getByRole("separator", { name: FILES }));
    expect(localStorage.getItem(`${STORAGE_PREFIX}atelier-xl`)).toBeNull();
    // L'autre disposition garde ses tailles.
    expect(localStorage.getItem(`${STORAGE_PREFIX}atelier-lg`)).not.toBeNull();
  });
});
