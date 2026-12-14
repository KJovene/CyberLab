import type { ReactNode } from "react";
import { Logo } from "./Logo";

type Props = {
  /** Repère court au-dessus du titre (ex. « Erreur 404 »). */
  code: string;
  title: string;
  children: ReactNode;
  /** Boutons et liens, l'action principale en premier. */
  actions: ReactNode;
};

/** Page d'état plein écran (page introuvable, erreur) : centrée, dans l'identité de l'application. */
export function StatusPage({ code, title, children, actions }: Props) {
  return (
    <main className="mx-auto flex min-h-[100dvh] w-full max-w-[720px] flex-col justify-center px-4 py-10">
      <p className="mb-10">
        <Logo size="sm" />
      </p>
      <p className="font-mono text-base text-sodium">{code}</p>
      <h1 className="mt-2 font-mono text-[28px] leading-tight font-bold text-papier">{title}</h1>
      <div className="mt-3 text-base text-brume">{children}</div>
      <div className="mt-6 flex flex-wrap gap-2">{actions}</div>
    </main>
  );
}
