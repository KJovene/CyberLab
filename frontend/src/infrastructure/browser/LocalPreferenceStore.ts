import type { PreferenceStore } from "@/application/ports/PreferenceStore";

/** `localStorage`, qui peut être refusé (navigation privée) ou plein : le réglage n'est alors pas gardé. */
export class LocalPreferenceStore implements PreferenceStore {
  read(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  write(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Voir le commentaire de la classe.
    }
  }

  remove(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch {
      // Voir le commentaire de la classe.
    }
  }
}
