"use client";

import { useState, useSyncExternalStore } from "react";
import { SignOutIcon } from "@/components/shell/icons";
import { NAV_ALERT, NAV_ICON, NAV_ITEM, NAV_LABEL } from "@/components/shell/navClasses";
import { forgetCachedTheme } from "@/components/settings/theme-client";
import { Button } from "@/components/ui/Button";
import { authClient } from "@/lib/auth-client";

const subscribeNothing = () => () => {};

type Props = {
  className?: string;
  /** `nav` : élément de la barre latérale et du tiroir (icône, libellé en infobulle quand la barre est réduite). */
  appearance?: "button" | "nav";
};

/** Bouton de déconnexion : supprime la session, oublie le thème en cache, puis renvoie vers la page de connexion. */
export function SignOutButton({ className = "", appearance = "button" }: Props) {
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
    // Le thème du compte ne doit pas suivre la personne suivante sur cet appareil (page de connexion).
    forgetCachedTheme();
    // Navigation complète : vide le cache du routeur et les pages gardées en mémoire (état d'un autre compte).
    window.location.assign(new URL("/connexion", window.location.origin).href);
  }

  const label = pending ? "Déconnexion…" : "Se déconnecter";
  const alert = failed ? (
    <span role="alert" className={appearance === "nav" ? NAV_ALERT : "text-sm text-alerte"}>
      Déconnexion impossible. Réessaie.
    </span>
  ) : null;

  if (appearance === "nav") {
    return (
      <div className={`relative grid gap-1 ${className}`}>
        {alert}
        <button type="button" onClick={signOut} disabled={pending || !hydrated} className={NAV_ITEM}>
          <SignOutIcon className={NAV_ICON} />
          <span className={NAV_LABEL}>{label}</span>
        </button>
      </div>
    );
  }

  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      {alert}
      <Button variant="ghost" onClick={signOut} disabled={pending || !hydrated}>
        {label}
      </Button>
    </span>
  );
}
