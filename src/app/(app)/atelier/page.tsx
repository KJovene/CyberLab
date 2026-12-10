import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Atelier } from "@/components/atelier/Atelier";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Atelier · CyberLab" };

/** Partie dynamique (session) : sous `<Suspense>` à cause de `cacheComponents`. */
async function Gate() {
  // Rien (base, secret) ne doit s'exécuter au prérendu.
  await connection();
  const user = await requireUser("/atelier");
  // Clé = compte : avec cacheComponents la page quittée reste montée ; un autre compte repart d'un état neuf.
  return <Atelier key={user.id} />;
}

/** L'Atelier : coder librement en Python ou JavaScript, scripts enregistrés sur le compte. */
export default function AtelierPage() {
  return (
    <Suspense fallback={<div className="h-[100dvh] bg-encre" aria-hidden="true" />}>
      <Gate />
    </Suspense>
  );
}
