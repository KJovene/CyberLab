/** Luminance relative WCAG d'une couleur `#RRGGBB` (0 noir, 1 blanc). */
export function luminance(hex: string): number {
  const n = parseInt(hex.replace("#", ""), 16);
  const canaux = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * canaux[0] + 0.7152 * canaux[1] + 0.0722 * canaux[2];
}

/** Rapport de contraste WCAG 2.x entre deux couleurs `#RRGGBB`. */
export function contrastRatio(fg: string, bg: string): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, "0").toUpperCase();

/** Couleur `fg` d'opacité `alpha` (0 à 1) composée sur le fond opaque `bg` (sRGB), en `#RRGGBB`. */
export function blend(fg: string, bg: string, alpha: number): string {
  const rgb = (hex: string) => {
    const n = parseInt(hex.replace("#", ""), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const f = rgb(fg);
  const b = rgb(bg);
  return `#${f.map((c, i) => hex2(c * alpha + b[i] * (1 - alpha))).join("")}`;
}
