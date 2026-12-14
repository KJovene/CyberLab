/**
 * Clavier virtuel (téléphone, tablette) : où poser la barre de symboles pour qu'elle reste juste au-dessus,
 * et quelle bande de l'écran reste visible pour l'éditeur (sans dépendance à React ni à CodeMirror).
 *
 * Le clavier ne réduit pas la fenêtre de mise en page (iOS Safari, Chrome Android par défaut) : seule la
 * fenêtre visible (`visualViewport`) rétrécit. Les coordonnées renvoyées sont celles de la fenêtre de
 * mise en page, comme `position: fixed` et `getBoundingClientRect`.
 */

type ViewportLike = Pick<VisualViewport, "width" | "height" | "offsetTop" | "offsetLeft" | "scale">;

/**
 * Hauteur cachée à partir de laquelle on parle de clavier : au-dessus des barres du navigateur qui
 * apparaissent et disparaissent (≈ 50 à 80 px), bien en dessous d'un clavier (≈ 250 px et plus).
 */
export const KEYBOARD_MIN_HEIGHT = 100;

export type KeyboardPlacement = {
  /** Bord gauche et largeur de la zone visible. */
  left: number;
  width: number;
  /** Bas de la zone visible (haut du clavier) : la barre se pose dessus. */
  bottom: number;
  /** Haut de la zone visible. */
  visibleTop: number;
};

/**
 * Placement de la barre au-dessus du clavier, ou `null` si aucun clavier ne cache le bas de l'écran.
 * Un zoom au doigt rétrécit aussi la fenêtre visible, mais `height × scale` reste égal à la hauteur
 * de la fenêtre : seul le clavier fait baisser ce produit.
 */
export function keyboardPlacement(viewport: ViewportLike | null | undefined, layoutHeight: number): KeyboardPlacement | null {
  if (!viewport) return null;
  if (layoutHeight - viewport.height * viewport.scale < KEYBOARD_MIN_HEIGHT) return null;
  return {
    left: viewport.offsetLeft,
    width: viewport.width,
    bottom: viewport.offsetTop + viewport.height,
    visibleTop: viewport.offsetTop,
  };
}

/** `transform` de la barre fixée en haut à gauche : posée sur le bas de la zone visible (-100 % de sa hauteur). */
export function barTransform(p: KeyboardPlacement): string {
  return `translate3d(${p.left}px, ${p.bottom}px, 0px) translateY(-100%)`;
}

/** Bande de l'écran que la barre de symboles laisse visible au-dessus du clavier. */
export type KeyboardBand = { visibleTop: number; barTop: number };

const bands = new Map<object, KeyboardBand>();
const listeners = new Set<() => void>();
let current: KeyboardBand | null = null;

/** Publiée par la barre qui flotte (`owner`), retirée par elle seule : une autre barre au repos ne l'efface pas. */
export function setKeyboardBand(owner: object, band: KeyboardBand | null) {
  if (band) bands.set(owner, band);
  else bands.delete(owner);
  const next = bands.values().next().value ?? null;
  if (next?.visibleTop === current?.visibleTop && next?.barTop === current?.barTop) return;
  current = next;
  for (const listener of [...listeners]) listener();
}

export function keyboardBand(): KeyboardBand | null {
  return current;
}

export function subscribeKeyboardBand(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
