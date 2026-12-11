import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ThemePicker } from "@/components/settings/ThemePicker";
import { MenuButton } from "@/components/shell/MenuButton";
import { getDb } from "@/server/db/client";
import { getSettings } from "@/server/settings";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Paramètres · CyberLab" };

/** Partie dynamique (session, paramètres du compte) : sous `<Suspense>` à cause de `cacheComponents`. */
async function Settings() {
  // Pilote SQLite synchrone : ne jamais l'ouvrir pendant le prérendu.
  await connection();
  const user = await requireUser("/parametres");
  const { theme } = await getSettings(getDb(), user.id);
  return <ThemePicker initialTheme={theme} />;
}

export default function SettingsPage() {
  return (
    // Même gabarit que l'accueil : pleine largeur à droite de la barre latérale, menu sur téléphone.
    <main className="w-full px-4 pt-3 pb-10 sm:px-6 md:pt-10 lg:px-10 lg:pb-16">
      <header className="mb-6 flex items-center gap-2">
        <MenuButton className="-ml-2" />
        <h1 className="font-mono text-[36px] leading-tight font-bold text-papier">Paramètres</h1>
      </header>
      <Suspense fallback={<p className="text-base text-brume">Chargement des paramètres…</p>}>
        <Settings />
      </Suspense>
    </main>
  );
}
