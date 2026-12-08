import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthFormFallback, AuthPageForm } from "@/components/auth/AuthPageForm";

export const metadata: Metadata = { title: "Inscription · CyberLab" };

export default function InscriptionPage({ searchParams }: PageProps<"/inscription">) {
  return (
    <>
      <h1 className="text-[24px] leading-tight font-bold text-papier">Crée ton compte</h1>
      <p className="mt-2 mb-6 text-base text-brume">
        Ton compte garde ta progression : tu la retrouves sur tous tes appareils.
      </p>
      <Suspense fallback={<AuthFormFallback fields={4} />}>
        <AuthPageForm mode="inscription" searchParams={searchParams} />
      </Suspense>
    </>
  );
}
