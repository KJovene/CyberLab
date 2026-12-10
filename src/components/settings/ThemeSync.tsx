"use client";

import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef } from "react";
import { applyTheme, currentTheme, readCachedTheme, syncFromAccount } from "./theme-client";

/** Pages sans session : le thème en cache (ou par défaut) y reste. */
const SIGNED_OUT_PATHS = new Set(["/connexion", "/inscription"]);

/**
 * Monté une fois dans la mise en page racine (sous `<Suspense>` : `usePathname`) :
 * - réapplique le thème en cache (le remontage du mode strict de React, en développement, efface
 *   l'attribut posé par le script d'avant affichage) ;
 * - au chargement d'une page connectée, et en quittant la connexion ou l'inscription (navigation côté
 *   client), lit le thème du compte : il gagne et remplace le cache ;
 * - après chaque navigation, réécrit `theme-color` (balise que Next peut réafficher).
 */
export function ThemeSync() {
  const pathname = usePathname();
  const previous = useRef<string | null>(null);

  useLayoutEffect(() => {
    applyTheme(readCachedTheme() ?? currentTheme());
  }, []);

  useEffect(() => {
    const from = previous.current;
    previous.current = pathname;
    if (SIGNED_OUT_PATHS.has(pathname)) return;
    if (from === null || SIGNED_OUT_PATHS.has(from)) void syncFromAccount();
    else applyTheme(currentTheme());
  }, [pathname]);

  return null;
}
