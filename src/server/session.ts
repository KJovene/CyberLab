import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeReturnPath } from "@/lib/auth-rules";
import { getAuth } from "./auth";

export type CurrentUser = { id: string; username: string; email: string };

/** En-tête posé par `src/proxy.ts` : chemin demandé, pour le paramètre `retour`. */
export const CURRENT_PATH_HEADER = "x-cyberlab-path";

/**
 * Utilisateur de la session courante (validée en base), ou `null`.
 * Lit les en-têtes de la requête : à appeler sous une frontière `<Suspense>` (cacheComponents).
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  // `headers()` d'abord : sous cacheComponents, rien (base, secret) ne doit s'exécuter au prérendu.
  const h = await headers();
  const session = await getAuth().api.getSession({ headers: h });
  if (!session) return null;
  const { id, email, username, displayUsername } = session.user;
  // Pseudo affiché : validé à l'inscription, identique au pseudo à la casse près.
  const shown = displayUsername ?? username;
  // Invariant : colonne `username` NOT NULL, pseudo exigé à l'inscription.
  if (!shown) throw new Error("Compte sans pseudo.");
  return { id, email, username: shown };
}

/** Utilisateur connecté, sinon redirection vers `/connexion?retour=<chemin courant>`. */
export async function requireUser(retour?: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (user) return user;
  const path = safeReturnPath(retour ?? (await headers()).get(CURRENT_PATH_HEADER));
  redirect(path === "/" ? "/connexion" : `/connexion?retour=${encodeURIComponent(path)}`);
}
