// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDesktopLayout } from "./useDesktopLayout";

/** `matchMedia` simulé pour une largeur d'écran (en rem, 16 px), avec notification des changements. */
function stubWidth(initialRem: number) {
  let width = initialRem;
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = Number(/min-width:\s*([\d.]+)rem/.exec(query)?.[1] ?? Number.NaN);
    return {
      get matches() {
        return width >= min;
      },
      media: query,
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    };
  });
  return {
    resize(rem: number) {
      width = rem;
      for (const l of [...listeners]) l();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDesktopLayout", () => {
  it("sans matchMedia (rendu serveur, tests) : null, la mise en page en onglets", () => {
    vi.stubGlobal("matchMedia", undefined);
    const { result } = renderHook(() => useDesktopLayout());
    expect(result.current).toBeNull();
  });

  it.each([
    [40, null],
    [63.9, null],
    [64, "lg"],
    [79.9, "lg"],
    [80, "xl"],
    [96, "2xl"],
    [120, "2xl"],
  ])("largeur %s rem → %s (points de rupture de Tailwind)", (rem, expected) => {
    stubWidth(rem);
    const { result } = renderHook(() => useDesktopLayout());
    expect(result.current).toBe(expected);
  });

  it("suit les changements de largeur (rotation de la tablette, fenêtre redimensionnée)", () => {
    const screen = stubWidth(70);
    const { result } = renderHook(() => useDesktopLayout());
    expect(result.current).toBe("lg");
    act(() => screen.resize(85));
    expect(result.current).toBe("xl");
    act(() => screen.resize(50));
    expect(result.current).toBeNull();
  });
});
