"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { Logo, LogoMark } from "@/components/ui/Logo";
import { Drawer } from "./Drawer";
import { CollapseIcon } from "./icons";
import { InlineScript } from "./InlineScript";
import { ICON_BUTTON, LOGO_LABEL, LOGO_LINK } from "./navClasses";
import { ShellContext } from "./shellContext";
import { RAIL_ID, readCollapsed, setCollapsed, SIDEBAR_SCRIPT, subscribeCollapsed } from "./sidebarState";
import { SidebarNav } from "./SidebarNav";

type Props = {
  /** Nom du joueur (rendu par le serveur), en bas de la navigation. */
  account: ReactNode;
  children: ReactNode;
};

/**
 * Cadre des pages connectées. Tablette et ordinateur (dès `md`, 768 px : un iPad en portrait garde la
 * navigation sous les yeux) : barre latérale à gauche, réductible en colonne d'icônes. Téléphone : pas de
 * barre permanente, la page affiche un bouton menu (`MenuButton`) qui ouvre la navigation en tiroir.
 *
 * L'affichage réduit est piloté en CSS par `data-reduite` sur la barre : posé avant le premier affichage
 * par un script (rechargement), puis par React. La largeur de la page n'en dépend pas autrement
 * (la barre est dans le flux) : le contenu prend toute la place restante.
 */
export function AppShell({ account, children }: Props) {
  // Hors `<Suspense>` : avec `cacheComponents`, le chemin doit être connu au prérendu. C'est le cas tant
  // que chaque route dynamique de `(app)` a un `generateStaticParams` (aujourd'hui `missions/[id]`) ; une
  // nouvelle route dynamique sans lui ferait échouer le build (voir la doc de `usePathname`, « Cache
  // Components », dans node_modules/next/dist/docs/app/api-reference/functions/use-pathname.md).
  const pathname = usePathname();
  // Hydratation : valeur du serveur (dépliée) ; le DOM, corrigé par le script, est gardé tel quel.
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  const [menuOpen, setMenuOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const shell = useMemo(
    () => ({
      menuOpen,
      openMenu: (from?: HTMLElement) => {
        opener.current = from ?? null;
        setMenuOpen(true);
      },
    }),
    [menuOpen],
  );
  const toggleLabel = collapsed ? "Déplier la barre latérale" : "Réduire la barre latérale";

  return (
    <ShellContext value={shell}>
      <div className="flex min-h-dvh">
        <div
          id={RAIL_ID}
          data-reduite={collapsed ? "" : undefined}
          suppressHydrationWarning
          className="group/rail sticky top-0 z-20 hidden h-dvh w-56 shrink-0 flex-col border-r border-trait bg-ardoise pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-[width] duration-150 data-reduite:w-16 md:flex"
        >
          <InlineScript html={SIDEBAR_SCRIPT} />
          <div className="flex items-center justify-between gap-2 py-2 pr-2 pl-3 group-data-reduite/rail:flex-col group-data-reduite/rail:justify-center group-data-reduite/rail:gap-1 group-data-reduite/rail:px-2 group-data-reduite/rail:pt-3">
            {/* Le logo ramène à l'accueil ; barre réduite : le symbole seul (même nom accessible). */}
            <Link href="/" aria-label={LOGO_LABEL} title={LOGO_LABEL} className={LOGO_LINK}>
              <Logo size="sm" className="min-w-0 truncate group-data-reduite/rail:hidden" />
              <LogoMark size={28} className="hidden group-data-reduite/rail:block" />
            </Link>
            <button
              type="button"
              aria-label={toggleLabel}
              title={toggleLabel}
              aria-expanded={!collapsed}
              aria-controls={RAIL_ID}
              onClick={() => setCollapsed(!collapsed)}
              className={ICON_BUTTON}
            >
              <CollapseIcon className="size-5 transition-transform group-data-reduite/rail:rotate-180" />
            </button>
          </div>
          <SidebarNav pathname={pathname} />
          <div className="mt-auto grid gap-1 border-t border-trait p-2">
            {account}
            <SignOutButton appearance="nav" />
          </div>
        </div>
        <div className="min-w-0 flex-1" inert={menuOpen}>
          {children}
        </div>
      </div>
      {menuOpen ? <Drawer pathname={pathname} account={account} onClose={closeMenu} returnFocus={opener} /> : null}
    </ShellContext>
  );
}
