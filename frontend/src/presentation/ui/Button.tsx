import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import { Link } from "react-router";

type Variant = "primary" | "secondary" | "ghost" | "danger";

/** Classes de chaque variante : un survol visible (jetons seulement), distinct du focus (contour global). */
export const BUTTON_VARIANTS: Record<Variant, string> = {
  primary: "bg-sodium text-encre font-bold hover:bg-sodium/90 hover:ring-2 hover:ring-sodium/40",
  secondary: "border border-trait text-papier hover:border-brume hover:bg-trait/20",
  ghost: "text-brume hover:bg-trait/20 hover:text-papier",
  danger: "border border-alerte text-alerte hover:bg-alerte/10",
};

type Props = {
  variant?: Variant;
  href?: string;
  /** Type du bouton (ignoré avec `href`) ; `button` par défaut. */
  type?: "button" | "submit";
  children?: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type">;

/** `data-variant` : variante rendue (l'action principale d'un écran est `primary`), lisible par les tests. */
export function Button({ variant = "secondary", href, type = "button", className = "", children, ...props }: Props) {
  const classes = `inline-flex min-h-11 items-center justify-center gap-2 rounded-control px-4 text-base transition-colors disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed ${BUTTON_VARIANTS[variant]} ${className}`;
  if (href) {
    // Les props compatibles (aria-*, id, data-*, onClick…) sont transmises au lien.
    const { disabled, ...rest } = props;
    return (
      <Link
        to={href}
        className={classes}
        data-variant={variant}
        aria-disabled={disabled || undefined}
        {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}
      >
        {children}
      </Link>
    );
  }
  return (
    <button type={type} className={classes} data-variant={variant} {...props}>
      {children}
    </button>
  );
}
