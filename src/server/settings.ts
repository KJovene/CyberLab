import "server-only";
import { eq } from "drizzle-orm";
import { DEFAULT_THEME, isThemeId, type ThemeId } from "@/lib/themes";
import type { Db } from "./db/client";
import { userSettings } from "./db/schema";

export type Settings = { theme: ThemeId };

/** Paramètres du compte ; valeurs par défaut tant que rien n'est enregistré (ou valeur devenue inconnue). */
export async function getSettings(db: Db, userId: string): Promise<Settings> {
  const row = db.select({ theme: userSettings.theme }).from(userSettings).where(eq(userSettings.userId, userId)).get();
  return { theme: isThemeId(row?.theme) ? row.theme : DEFAULT_THEME };
}

/** Enregistre le thème du compte (identifiant déjà validé). */
export async function setTheme(db: Db, userId: string, theme: ThemeId): Promise<void> {
  db.insert(userSettings)
    .values({ userId, theme })
    .onConflictDoUpdate({ target: userSettings.userId, set: { theme, updatedAt: new Date() } })
    .run();
}
