import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUser } from "@/server/session";
import { RuntimeHarness } from "./RuntimeHarness";

/** Partie dynamique (session) : sous `<Suspense>` à cause de `cacheComponents`. */
async function Gate() {
  await connection();
  await requireUser("/dev/runtime");
  return <RuntimeHarness />;
}

/** Page de test interne de l'exécuteur de code (non liée, absente en production). */
export default function DevRuntimePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <main className="mx-auto w-full max-w-[900px] px-4 py-8">
      <h1 className="mb-4 font-mono text-2xl font-bold text-papier">Exécuteur de code (test interne)</h1>
      <Suspense fallback={null}>
        <Gate />
      </Suspense>
    </main>
  );
}
