import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ThemePicker } from "@/components/settings/ThemePicker";
import { Button } from "@/components/ui/Button";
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
    <main className="w-full px-4 py-8 sm:px-8 sm:py-12">
      <Button href="/" variant="ghost" className="-ml-4">
        Retour aux missions
      </Button>
      <h1 className="mt-4 mb-6 font-mono text-[36px] leading-tight font-bold text-papier">Paramètres</h1>
      <Suspense fallback={<p className="text-base text-brume">Chargement des paramètres…</p>}>
        <Settings />
      </Suspense>
    </main>
  );
}
