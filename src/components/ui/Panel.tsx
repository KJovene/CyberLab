import { useId, type HTMLAttributes, type ReactNode } from "react";

type Tone = "default" | "success" | "accent";

const borders: Record<Tone, string> = {
  default: "border-trait",
  success: "border-signal",
  accent: "border-sodium",
};

type Props = {
  as?: "section" | "div" | "aside";
  title?: string;
  /** Niveau du titre (défaut 2). */
  headingLevel?: 2 | 3;
  /** Id du titre ; sinon généré. Permet de le référencer (aria-describedby…). */
  headingId?: string;
  tone?: Tone;
  className?: string;
  children?: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, "title">;

/**
 * Panneau titré. Le conteneur est nommé par son titre (`aria-labelledby`) ;
 * avec `as="div"` un panneau titré reçoit `role="group"` (un div n'a pas de rôle de région).
 */
export function Panel({
  as: Tag = "section",
  title,
  headingLevel = 2,
  headingId,
  tone = "default",
  className = "",
  children,
  ...rest
}: Props) {
  const autoId = useId();
  const titleId = headingId ?? autoId;
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return (
    <Tag
      role={Tag === "div" && title ? "group" : undefined}
      aria-labelledby={title ? titleId : undefined}
      {...rest}
      className={`rounded-panel border bg-ardoise p-4 ${borders[tone]} ${className}`}
    >
      {title ? (
        <Heading id={titleId} className="mb-2 text-lg font-bold text-papier">
          {title}
        </Heading>
      ) : null}
      {children}
    </Tag>
  );
}
