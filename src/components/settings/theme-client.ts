/**
 * Thème côté navigateur : appliquer (`data-theme` sur `<html>`, `theme-color`), mettre en cache
 * (`localStorage`, lu par le script d'avant affichage), enregistrer sur le compte (`/api/settings`).
 * Le thème du compte gagne au chargement et à la connexion (`syncFromAccount`), sauf si le joueur
 * vient d'en choisir un autre.
 */
import { DEFAULT_THEME, isThemeId, THEME_STORAGE_KEY, type ThemeId } from "@/lib/themes";
import { THEME_COLORS } from "./theme-script";

const listeners = new Set<() => void>();
/** Nombre de choix du joueur : une lecture du compte commencée avant un choix est ignorée. */
let choices = 0;
/** Enregistrements l'un après l'autre : le dernier choix est le dernier écrit. */
let saving: Promise<unknown> = Promise.resolve();

/** Thème affiché (attribut de `<html>`). */
export function currentTheme(): ThemeId {
  const t = document.documentElement.getAttribute("data-theme");
  return isThemeId(t) ? t : DEFAULT_THEME;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Thème mis en cache sur cet appareil, ou `null`. */
export function readCachedTheme(): ThemeId | null {
  try {
    const t = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeId(t) ? t : null;
  } catch {
    return null;
  }
}

function cacheTheme(theme: ThemeId) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Stockage indisponible : le thème vaut pour cette page seulement.
  }
}

/** Oublie le thème mis en cache (déconnexion : sur un appareil partagé, la personne suivante voit le défaut). */
export function forgetCachedTheme(): void {
  try {
    localStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    // Stockage indisponible : rien n'était en cache.
  }
}

/** Affiche un thème (sans l'enregistrer). */
export function applyTheme(theme: ThemeId): void {
  const root = document.documentElement;
  if (root.getAttribute("data-theme") !== theme) root.setAttribute("data-theme", theme);
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute("content", THEME_COLORS[theme]);
  for (const listener of listeners) listener();
}

/** Choix du joueur : appliqué tout de suite, mis en cache, puis enregistré. `false` si l'enregistrement échoue. */
export function chooseTheme(theme: ThemeId): Promise<boolean> {
  choices += 1;
  applyTheme(theme);
  cacheTheme(theme);
  const save = saving.then(() =>
    fetch("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme }),
    }).then(
      (r) => r.ok,
      () => false,
    ),
  );
  saving = save;
  return save;
}

/** Lit le thème du compte et l'applique (il remplace le cache). Sans session ou en cas d'erreur : rien ne change. */
export async function syncFromAccount(): Promise<void> {
  const before = choices;
  try {
    const r = await fetch("/api/settings", { cache: "no-store" });
    if (!r.ok) return;
    const body: unknown = await r.json();
    const theme = typeof body === "object" && body !== null ? (body as { theme?: unknown }).theme : undefined;
    if (before !== choices || !isThemeId(theme)) return;
    applyTheme(theme);
    cacheTheme(theme);
  } catch {
    // Hors ligne : le thème en cache reste affiché.
  }
}
