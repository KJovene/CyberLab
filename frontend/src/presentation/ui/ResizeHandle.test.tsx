// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Group, Panel } from "react-resizable-panels";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResizeHandle, resizeHandleClasses } from "./ResizeHandle";

// jsdom ne mesure rien : la bibliothèque a seulement besoin que ResizeObserver existe.
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", NoResizeObserver);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderHandle(orientation: "horizontal" | "vertical", onReset = vi.fn()) {
  render(
    <Group orientation={orientation}>
      <Panel id="a">A</Panel>
      <ResizeHandle label="Redimensionner la liste des fichiers" orientation={orientation} onReset={onReset} />
      <Panel id="b" defaultSize="40%">
        B
      </Panel>
    </Group>,
  );
  return { handle: screen.getByRole("separator", { name: "Redimensionner la liste des fichiers" }), onReset };
}

describe("ResizeHandle", () => {
  it("est un séparateur focalisable, avec un libellé en français", () => {
    const { handle } = renderHandle("horizontal");
    expect(handle).toHaveAttribute("aria-label", "Redimensionner la liste des fichiers");
    expect(handle).toHaveAttribute("tabindex", "0");
    // Panneaux côte à côte : la barre est verticale.
    expect(handle).toHaveAttribute("aria-orientation", "vertical");
  });

  it("barre horizontale entre deux zones empilées", () => {
    const { handle } = renderHandle("vertical");
    expect(handle).toHaveAttribute("aria-orientation", "horizontal");
    expect(handle.className).toMatch(/(^|\s)h-2(\s|$)/);
  });

  it("le double-clic remet les tailles par défaut (et seulement le nôtre : celui de la bibliothèque est coupé)", () => {
    const { handle, onReset } = renderHandle("horizontal");
    fireEvent.doubleClick(handle);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("le titre indique le double-clic", () => {
    const { handle } = renderHandle("horizontal");
    expect(handle).toHaveAttribute("title", expect.stringContaining("double-clic"));
  });

  it.each(["horizontal", "vertical"] as const)("survol et focus visibles, avec les jetons du thème (%s)", (orientation) => {
    const classes = resizeHandleClasses(orientation);
    expect(classes).toMatch(/(^|\s)hover:/);
    expect(classes).toMatch(/(^|\s)focus-visible:/);
    // État de la bibliothèque (pointeur au-dessus de la zone de saisie élargie, glissement, focus).
    for (const state of ["hover", "active", "focus"]) expect(classes).toContain(`data-[separator=${state}]:`);
    // Seulement des jetons du design system (les thèmes les redéfinissent).
    const colors = (classes.match(/\b(?:bg|text|border|outline|ring)-[a-z]+(?:\/\d+)?/g) ?? []).filter((c) => c !== "outline-offset");
    // Le contour du focus reste visible, rentré dans la poignée (le panneau voisin ne le masque pas).
    expect(classes).toContain("focus-visible:outline-offset-[-2px]");
    for (const c of colors) expect(c, c).toMatch(/-(encre|ardoise|trait|brume|papier|sodium|signal|alerte|none|transparent)(\/\d+)?$/);
  });

  it("la poignée au repos garde une ligne de couleur `trait` (bordure lisible dans tous les thèmes)", () => {
    const { handle } = renderHandle("horizontal");
    expect(handle.innerHTML).toContain("bg-trait");
  });
});
