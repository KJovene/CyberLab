import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthFormFallback, AuthPageForm } from "@/components/auth/AuthPageForm";

export const metadata: Metadata = { title: "Connexion · CyberLab" };

export default function ConnexionPage({ searchParams }: PageProps<"/connexion">) {
  return (
    <>
      <h1 className="text-[24px] leading-tight font-bold text-papier">Connexion</h1>
      <p className="mt-2 mb-6 text-base text-brume">Connecte-toi pour reprendre tes missions là où tu les as laissées.</p>
      <Suspense fallback={<AuthFormFallback fields={2} />}>
        <AuthPageForm mode="connexion" searchParams={searchParams} />
      </Suspense>
    </>
  );
}
