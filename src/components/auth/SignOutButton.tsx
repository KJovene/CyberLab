"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { authClient } from "@/lib/auth-client";

/** Bouton de déconnexion : supprime la session puis renvoie vers la page de connexion. */
export function SignOutButton({ className = "" }: { className?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setPending(true);
    setFailed(false);
    try {
      const { error } = await authClient.signOut();
      if (error) throw error;
    } catch {
      setFailed(true);
      setPending(false);
      return;
    }
    router.replace("/connexion");
    router.refresh();
  }

  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      {failed ? (
        <span role="alert" className="text-sm text-alerte">
          Déconnexion impossible. Réessaie.
        </span>
      ) : null}
      <Button variant="ghost" onClick={signOut} disabled={pending}>
        {pending ? "Déconnexion…" : "Se déconnecter"}
      </Button>
    </span>
  );
}
