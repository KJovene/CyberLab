import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";

const variants: Record<Variant, string> = {
  primary: "bg-sodium text-encre font-bold hover:bg-sodium/90",
  secondary: "border border-trait text-papier hover:bg-trait/20",
  ghost: "text-brume hover:bg-trait/20 hover:text-papier",
  danger: "border border-alerte text-alerte hover:bg-alerte/15",
};

type Props = {
  variant?: Variant;
  href?: string;
  children?: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type">;

export function Button({ variant = "secondary", href, className = "", children, ...props }: Props) {
  const classes = `inline-flex min-h-11 items-center justify-center gap-2 rounded-control px-4 text-base transition-colors disabled:opacity-50 ${variants[variant]} ${className}`;
  if (href) {
    return (
      <Link href={href} className={classes}>
        {children}
      </Link>
    );
  }
  return (
    <button type="button" className={classes} {...props}>
      {children}
    </button>
  );
}
