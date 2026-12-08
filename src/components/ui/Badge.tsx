import type { ReactNode } from "react";

type Tone = "neutral" | "success" | "accent";

const tones: Record<Tone, string> = {
  neutral: "border-trait text-brume",
  success: "border-signal text-signal",
  accent: "border-sodium text-sodium",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children?: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-control border px-2 py-0.5 text-sm ${tones[tone]}`}>
      {children}
    </span>
  );
}
