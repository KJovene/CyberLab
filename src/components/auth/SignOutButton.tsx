"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/Button";
import { authClient } from "@/lib/auth-client";

const subscribeNothing = () => () => {};

/** Bouton de déconnexion : supprime la session puis renvoie vers la page de connexion. */
export function SignOutButton({ className = "" }: { className?: string }) {
  // Désactivé avant l'hydratation : un clic trop tôt serait perdu.
  const hydrated = useSyncExternalStore(subscribeNothing, () => true, () => false);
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
    // Navigation complète : vide le cache du routeur et les pages gardées en mémoire (état d'un autre compte).
    window.location.assign(new URL("/connexion", window.location.origin).href);
  }

  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      {failed ? (
        <span role="alert" className="text-sm text-alerte">
          Déconnexion impossible. Réessaie.
        </span>
      ) : null}
      <Button variant="ghost" onClick={signOut} disabled={pending || !hydrated}>
        {pending ? "Déconnexion…" : "Se déconnecter"}
      </Button>
    </span>
  );
}
