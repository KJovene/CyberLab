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
 *
 * `refresh: true` uniquement dans un route handler : la session y est prolongée (au-delà de
 * `updateAge`) et le cookie prolongé part avec la réponse (plugin `nextCookies`). Un composant
 * serveur ne peut pas écrire de cookie : il ne prolonge rien, sinon la base serait prolongée sans
 * le cookie et la prolongation suivante (sauvegarde automatique) n'aurait lieu qu'un jour plus tard.
 */
export async function getCurrentUser({ refresh = false }: { refresh?: boolean } = {}): Promise<CurrentUser | null> {
  // `headers()` d'abord : sous cacheComponents, rien (base, secret) ne doit s'exécuter au prérendu.
  const h = await headers();
  const session = await getAuth().api.getSession({ headers: h, query: { disableRefresh: !refresh } });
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
