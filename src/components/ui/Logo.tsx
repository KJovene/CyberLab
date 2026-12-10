/**
 * Logo de CyberLab : une invite de terminal (`>` et curseur ambre) dans les coins d'un cadre de visée,
 * le « périmètre autorisé » de chaque mission. Couleurs = jetons du thème actif (variables CSS) :
 * le logo suit les cinq thèmes. Les icônes de l'onglet et de l'écran d'accueil (`src/app/icon.svg`,
 * `public/icons/`) en sont la version fixe, sur fond Encre.
 */

/** Tracés communs au composant et aux icônes (grille de 32 unités). */
export const LOGO_PATHS = {
  corners: "M5 11V5h6M21 5h6v6M27 21v6h-6M11 27H5v-6",
  chevron: "M9 11.5l5 4.5-5 4.5",
  cursor: { x: 17.5, y: 11, width: 5.5, height: 10, rx: 0.75 },
} as const;

type MarkProps = {
  /** Côté en pixels. */
  size?: number;
  className?: string;
};

/** Le symbole seul, décoratif (le nom est donné par le texte ou l'`aria-label` voisin). */
export function LogoMark({ size = 32, className = "" }: MarkProps) {
  const { corners, chevron, cursor } = LOGO_PATHS;
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className}`}
      data-testid="logo-mark"
    >
      <path
        d={corners}
        fill="none"
        stroke="var(--color-brume)"
        strokeWidth={2.25}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={chevron}
        fill="none"
        stroke="var(--color-papier)"
        strokeWidth={2.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect {...cursor} fill="var(--color-sodium)" />
    </svg>
  );
}

type LogoProps = {
  /** Taille du symbole ; le nom s'aligne dessus. */
  size?: "sm" | "md" | "lg";
  className?: string;
};

const SIZES = {
  sm: { mark: 24, text: "text-lg" },
  md: { mark: 32, text: "text-[28px]" },
  lg: { mark: 44, text: "text-[36px]" },
} as const;

/** Symbole + nom « CyberLab » (Atkinson Hyperlegible Mono, comme les titres). */
export function Logo({ size = "md", className = "" }: LogoProps) {
  const s = SIZES[size];
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <LogoMark size={s.mark} />
      <span className={`font-mono leading-tight font-bold text-papier ${s.text}`}>CyberLab</span>
    </span>
  );
}
