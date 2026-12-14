import { palettes } from "@/components/ui/tokens";
import { DEFAULT_THEME, THEME_IDS, THEME_STORAGE_KEY } from "@/lib/themes";

/** Couleur de la barre du navigateur (`theme-color`) : le fond de page de chaque thème. */
export const THEME_COLORS = Object.fromEntries(THEME_IDS.map((id) => [id, palettes[id].encre]));

/**
 * Script en ligne du `<head>` (src/app/layout.tsx) : exécuté pendant l'analyse du HTML, avant le premier
 * affichage, il pose `data-theme` sur `<html>` depuis le cache du navigateur (sinon le thème par défaut) et
 * la couleur `theme-color`. La balise `theme-color` peut arriver après le script : elle est remise à jour
 * à la fin de l'analyse, avec le thème alors en place (le thème du compte a pu arriver entre-temps).
 * Sans dépendance, en ES5, et sans effet si `localStorage` est indisponible (navigation privée stricte).
 */
export function themeScript(): string {
  return `(function(){var d=document.documentElement,c=${JSON.stringify(THEME_COLORS)},t=${JSON.stringify(DEFAULT_THEME)};try{var s=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(s&&Object.prototype.hasOwnProperty.call(c,s))t=s}catch(e){}d.setAttribute("data-theme",t);function m(){var v=c[d.getAttribute("data-theme")]||c[t],e=document.querySelectorAll('meta[name="theme-color"]');for(var i=0;i<e.length;i++)e[i].setAttribute("content",v)}m();document.addEventListener("DOMContentLoaded",m)})()`;
}
