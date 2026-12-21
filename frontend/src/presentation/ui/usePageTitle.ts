import { useEffect } from "react";

/** Titre de l'onglet du navigateur : « Connexion · CyberLab », ou « CyberLab » sans argument. */
export function usePageTitle(title?: string): void {
  useEffect(() => {
    document.title = title === undefined ? "CyberLab" : `${title} · CyberLab`;
  }, [title]);
}
