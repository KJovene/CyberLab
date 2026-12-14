"use client";

import { use } from "react";
import { MenuIcon } from "./icons";
import { ShellContext } from "./shellContext";

/**
 * Bouton menu du téléphone (sous `md`), placé dans la barre du haut de chaque page : ouvre la navigation
 * en tiroir. Dès `md`, la barre latérale est toujours là et le bouton disparaît.
 */
export function MenuButton({ className = "" }: { className?: string }) {
  const shell = use(ShellContext);
  if (!shell) return null;
  return (
    <button
      type="button"
      aria-label="Menu"
      aria-haspopup="dialog"
      aria-expanded={shell.menuOpen}
      onClick={(e) => shell.openMenu(e.currentTarget)}
      className={`inline-flex size-11 shrink-0 items-center justify-center rounded-control text-brume transition-colors hover:bg-trait/20 hover:text-papier md:hidden ${className}`}
    >
      <MenuIcon className="size-6" />
    </button>
  );
}
