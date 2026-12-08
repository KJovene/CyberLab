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
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return null;
  const { id, email, username, displayUsername } = session.user;
  return { id, email, username: displayUsername ?? username ?? session.user.name };
}

/** Utilisateur connecté, sinon redirection vers `/connexion?retour=<chemin courant>`. */
export async function requireUser(retour?: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (user) return user;
  const path = safeReturnPath(retour ?? (await headers()).get(CURRENT_PATH_HEADER));
  redirect(path === "/" ? "/connexion" : `/connexion?retour=${encodeURIComponent(path)}`);
}
