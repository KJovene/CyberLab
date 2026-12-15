"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { Logo } from "@/components/ui/Logo";
import { CloseIcon } from "./icons";
import { ICON_BUTTON, LOGO_LABEL, LOGO_LINK } from "./navClasses";
import { SidebarNav } from "./SidebarNav";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Largeur de la barre latérale permanente (`md` de Tailwind) : le tiroir n'y a plus lieu d'être. */
const RAIL_QUERY = "(min-width: 48rem)";

type Props = {
  pathname: string;
  account: ReactNode;
  onClose: () => void;
  /** Élément qui reprend le focus à la fermeture (bouton menu) ; à défaut, celui qui l'avait à l'ouverture. */
  returnFocus?: RefObject<HTMLElement | null>;
};

/**
 * Navigation en tiroir du téléphone, par-dessus la page (le reste est inerte, voir AppShell) sous le voile
 * des thèmes (`--voile`, qui assombrit la page même en clair) et sans la faire défiler : focus
 * piégé dans le tiroir, Échap, le fond ou « Fermer » le referment ; le focus revient au bouton menu.
 */
export function Drawer({ pathname, account, onClose, returnFocus }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = returnFocus?.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    closeButton.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [returnFocus]);

  // La page derrière ne défile pas (iOS fait défiler le document sous un élément fixe) ; rétablie à la fermeture.
  useEffect(() => {
    const html = document.documentElement;
    const before = [html.style.overflow, document.body.style.overflow];
    html.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      [html.style.overflow, document.body.style.overflow] = before;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && panel.current.contains(active);
      if (!inside || (e.shiftKey && active === first) || (!e.shiftKey && active === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    // Passage en largeur tablette (rotation…) : la barre latérale prend le relais.
    const wide = window.matchMedia?.(RAIL_QUERY);
    const onWide = (e: MediaQueryListEvent) => {
      if (e.matches) onClose();
    };
    wide?.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      wide?.removeEventListener("change", onWide);
    };
  }, [onClose]);

  return (
    <div className="md:hidden">
      <div data-testid="fond-du-tiroir" aria-hidden="true" onClick={onClose} className="fixed inset-0 z-40 bg-(--voile)" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col overflow-y-auto overscroll-contain border-r border-trait bg-ardoise pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex items-center justify-between gap-2 py-2 pr-2 pl-4">
          <Link href="/" aria-label={LOGO_LABEL} title={LOGO_LABEL} onClick={onClose} className={LOGO_LINK}>
            <Logo size="sm" />
          </Link>
          <button ref={closeButton} type="button" aria-label="Fermer le menu" onClick={onClose} className={ICON_BUTTON}>
            <CloseIcon className="size-6" />
          </button>
        </div>
        <SidebarNav pathname={pathname} onNavigate={onClose} />
        <div className="mt-auto grid gap-1 border-t border-trait p-2">
          {account}
          <SignOutButton appearance="nav" />
        </div>
      </div>
    </div>
  );
}
