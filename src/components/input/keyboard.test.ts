import { afterEach, describe, expect, it, vi } from "vitest";
import { barTransform, keyboardBand, keyboardPlacement, setKeyboardBand, subscribeKeyboardBand } from "./keyboard";

const viewport = (v: Partial<VisualViewport>) =>
  ({ width: 390, height: 844, offsetTop: 0, offsetLeft: 0, scale: 1, ...v }) as VisualViewport;

describe("keyboardPlacement", () => {
  it("clavier fermé (fenêtre visible = fenêtre de mise en page) : pas de placement", () => {
    expect(keyboardPlacement(viewport({ height: 844 }), 844)).toBeNull();
    // Barres du navigateur qui bougent : quelques dizaines de pixels, pas un clavier.
    expect(keyboardPlacement(viewport({ height: 790 }), 844)).toBeNull();
  });

  it("sans visualViewport : pas de placement", () => {
    expect(keyboardPlacement(undefined, 844)).toBeNull();
    expect(keyboardPlacement(null, 844)).toBeNull();
  });

  it("clavier ouvert : la barre se cale sur le bas de la zone visible", () => {
    expect(keyboardPlacement(viewport({ height: 500 }), 844)).toEqual({ left: 0, width: 390, bottom: 500, visibleTop: 0 });
  });

  it("zone visible décalée (iOS fait défiler la page sous le clavier) : on suit offsetTop", () => {
    expect(keyboardPlacement(viewport({ height: 480, offsetTop: 120, offsetLeft: 4, width: 386 }), 844)).toEqual({
      left: 4,
      width: 386,
      bottom: 600,
      visibleTop: 120,
    });
  });

  it("zoom au doigt sans clavier (hauteur × échelle ≈ fenêtre) : pas de placement", () => {
    expect(keyboardPlacement(viewport({ height: 422, width: 195, scale: 2, offsetTop: 200 }), 844)).toBeNull();
  });

  it("transformation : translation sur le bas de la zone, la barre au-dessus (-100 %)", () => {
    expect(barTransform({ left: 4, width: 386, bottom: 600, visibleTop: 120 })).toBe("translate3d(4px, 600px, 0px) translateY(-100%)");
  });
});

describe("bande visible au-dessus de la barre", () => {
  afterEach(() => {
    setKeyboardBand(A, null);
    setKeyboardBand(B, null);
  });
  const A = {};
  const B = {};

  it("publiée par une barre, retirée par la même ; une autre barre au repos ne l'efface pas", () => {
    const listener = vi.fn();
    const stop = subscribeKeyboardBand(listener);
    setKeyboardBand(A, { visibleTop: 0, barTop: 400 });
    expect(keyboardBand()).toEqual({ visibleTop: 0, barTop: 400 });
    setKeyboardBand(B, null);
    expect(keyboardBand()).toEqual({ visibleTop: 0, barTop: 400 });
    setKeyboardBand(A, null);
    expect(keyboardBand()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    setKeyboardBand(A, { visibleTop: 0, barTop: 300 });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("une valeur identique ne prévient personne", () => {
    const listener = vi.fn();
    const stop = subscribeKeyboardBand(listener);
    setKeyboardBand(A, { visibleTop: 0, barTop: 400 });
    setKeyboardBand(A, { visibleTop: 0, barTop: 400 });
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });
});
