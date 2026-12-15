/**
 * Classes partagées des éléments de la navigation (barre latérale et tiroir). Les variantes
 * `group-data-reduite/rail:` ne s'appliquent que dans la barre réduite (`data-reduite` sur la barre,
 * `group/rail`) : le tiroir du téléphone garde toujours ses libellés.
 * Survol (`hover:`) distinct du focus (contour global) ; couleurs : jetons seulement.
 */

/** Lien ou bouton de la navigation ; actif : `aria-current="page"`. */
export const NAV_ITEM =
  "group/item relative flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-left text-base text-brume transition-colors hover:bg-trait/20 hover:text-papier disabled:cursor-not-allowed disabled:opacity-50 aria-[current=page]:bg-trait/25 aria-[current=page]:font-bold aria-[current=page]:text-papier aria-[current=page]:shadow-[inset_3px_0_0_var(--color-sodium)] aria-[current=page]:hover:bg-trait/40 group-data-reduite/rail:justify-center group-data-reduite/rail:px-0";

/** Ligne non cliquable de la navigation (nom du joueur). */
export const NAV_STATIC =
  "group/item relative flex min-h-11 w-full items-center gap-3 px-3 text-base text-papier group-data-reduite/rail:justify-center group-data-reduite/rail:px-0";

export const NAV_ICON = "size-5 shrink-0";

/**
 * Libellé : dans la barre réduite, il devient une infobulle (au survol, au focus clavier). Il reste dans
 * l'arbre d'accessibilité (opacité nulle, pas `hidden`) : le nom accessible ne change pas.
 */
export const NAV_LABEL =
  "min-w-0 truncate group-data-reduite/rail:pointer-events-none group-data-reduite/rail:absolute group-data-reduite/rail:left-full group-data-reduite/rail:z-30 group-data-reduite/rail:ml-2 group-data-reduite/rail:max-w-60 group-data-reduite/rail:rounded-control group-data-reduite/rail:border group-data-reduite/rail:border-trait group-data-reduite/rail:bg-ardoise group-data-reduite/rail:px-2 group-data-reduite/rail:py-1 group-data-reduite/rail:text-sm group-data-reduite/rail:font-normal group-data-reduite/rail:text-papier group-data-reduite/rail:opacity-0 group-data-reduite/rail:group-hover/item:opacity-100 group-data-reduite/rail:group-focus-visible/item:opacity-100";

/** Message d'erreur sous un élément ; barre réduite : bulle à droite de la colonne. */
export const NAV_ALERT =
  "px-3 text-sm text-alerte group-data-reduite/rail:absolute group-data-reduite/rail:bottom-0 group-data-reduite/rail:left-full group-data-reduite/rail:z-30 group-data-reduite/rail:ml-2 group-data-reduite/rail:w-56 group-data-reduite/rail:rounded-control group-data-reduite/rail:border group-data-reduite/rail:border-alerte group-data-reduite/rail:bg-ardoise group-data-reduite/rail:p-2";

/** Bouton icône seule (réduire la barre, menu, fermer le tiroir). */
export const ICON_BUTTON =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-control text-brume transition-colors hover:bg-trait/20 hover:text-papier";

/**
 * Logo « CyberLab » en tête de la barre latérale et du tiroir : lien vers l'accueil. Survol : le fond
 * des éléments de la navigation ; le nom passe en ambre (visible en sombre comme en clair).
 */
export const LOGO_LINK =
  "-m-1 inline-flex min-w-0 max-w-full items-center rounded-control p-1 transition-colors hover:bg-trait/20 [&_span]:transition-colors hover:[&_span]:text-sodium";

export const LOGO_LABEL = "CyberLab — accueil";
