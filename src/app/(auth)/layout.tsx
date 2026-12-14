import type { ReactNode } from "react";
import { Logo } from "@/components/ui/Logo";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col justify-center px-4 py-10">
      <p className="mb-6">
        <Logo size="md" />
      </p>
      <div className="rounded-panel border border-trait bg-ardoise p-5 sm:p-6">{children}</div>
    </main>
  );
}
