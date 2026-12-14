"use client";

import Link from "next/link";
import type { ComponentType, SVGProps } from "react";
import { AtelierIcon, HomeIcon, MissionsIcon, SettingsIcon } from "./icons";
import { NAV_ICON, NAV_ITEM, NAV_LABEL } from "./navClasses";

type Item = {
  href: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** La page affichée relève de cet élément. */
  matches: (pathname: string) => boolean;
};

const within = (base: string) => (p: string) => p === base || p.startsWith(`${base}/`);

export const NAV_ITEMS: Item[] = [
  { href: "/", label: "Accueil", icon: HomeIcon, matches: (p) => p === "/" },
  // Le catalogue et chaque mission (`/missions/<id>`).
  { href: "/missions", label: "Missions", icon: MissionsIcon, matches: within("/missions") },
  { href: "/atelier", label: "Atelier", icon: AtelierIcon, matches: within("/atelier") },
  { href: "/parametres", label: "Paramètres", icon: SettingsIcon, matches: within("/parametres") },
];

/** Liens principaux ; `onNavigate` : le tiroir se referme quand on choisit une page. */
export function SidebarNav({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  return (
    <nav aria-label="Navigation principale" className="px-2">
      <ul className="grid gap-1">
        {NAV_ITEMS.map(({ href, label, icon: Icon, matches }) => (
          <li key={href}>
            <Link
              href={href}
              aria-label={label}
              aria-current={matches(pathname) ? "page" : undefined}
              onClick={onNavigate}
              className={NAV_ITEM}
            >
              <Icon className={NAV_ICON} />
              <span className={NAV_LABEL}>{label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
