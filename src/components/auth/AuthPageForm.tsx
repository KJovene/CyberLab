import { redirect } from "next/navigation";
import { safeReturnPath } from "@/lib/auth-rules";
import { getCurrentUser } from "@/server/session";
import { AuthForm } from "./AuthForm";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Partie dynamique des pages de connexion et d'inscription (à placer sous `<Suspense>`) :
 * lit `retour`, renvoie une personne déjà connectée vers ce chemin, sinon affiche le formulaire.
 */
export async function AuthPageForm({ mode, searchParams }: { mode: "connexion" | "inscription"; searchParams: SearchParams }) {
  const retour = safeReturnPath((await searchParams).retour);
  if (await getCurrentUser()) redirect(retour);
  return <AuthForm mode={mode} retour={retour} />;
}

/** Réserve la place du formulaire pendant le chargement (pas de saut de mise en page). */
export function AuthFormFallback({ fields }: { fields: number }) {
  return <div aria-hidden="true" style={{ minHeight: `${fields * 5.5 + 7}rem` }} />;
}
