import type { ReactNode } from "react";

type Tone = "default" | "success" | "accent";

const borders: Record<Tone, string> = {
  default: "border-trait",
  success: "border-signal",
  accent: "border-sodium",
};

type Props = {
  as?: "section" | "div" | "aside";
  title?: string;
  tone?: Tone;
  className?: string;
  children?: ReactNode;
};

export function Panel({ as: Tag = "section", title, tone = "default", className = "", children }: Props) {
  return (
    <Tag
      aria-label={title}
      className={`rounded-panel border bg-ardoise p-4 ${borders[tone]} ${className}`}
    >
      {title ? <h2 className="mb-2 text-lg font-bold text-papier">{title}</h2> : null}
      {children}
    </Tag>
  );
}
