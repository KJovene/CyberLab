import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE_PREFIX } from "@/lib/auth-rules";
import { publicOrigin, workerScriptCsp } from "@/lib/security-headers";

/** Sans session : pages d'authentification et route de santé (Docker). */
const PUBLIC_PATHS = new Set(["/connexion", "/inscription", "/api/health"]);
const CURRENT_PATH_HEADER = "x-cyberlab-path";
const SCRIPT_CHUNKS = "/_next/static/chunks/";

/**
 * - Morceaux de scripts (`/_next/static/chunks/*`, d'où démarrent les workers) : politique des workers,
 *   origine lue à l'exécution dans `BETTER_AUTH_URL` (remplace la politique de repli de `next.config.ts`).
 * - Ailleurs, contrôle optimiste (présence du cookie de session, sans base de données) :
 *   pages : redirection vers `/connexion?retour=<chemin>` ; `/api/*` (hors `/api/auth/*`) : 401 JSON.
 *   La session est ensuite validée côté serveur (`getCurrentUser`/`requireUser`, route handlers).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith(SCRIPT_CHUNKS)) {
    const response = NextResponse.next();
    response.headers.set("Content-Security-Policy", workerScriptCsp(publicOrigin(process.env.BETTER_AUTH_URL)));
    return response;
  }
  if (pathname === "/api/auth" || pathname.startsWith("/api/auth/") || PUBLIC_PATHS.has(pathname)) {
    return NextResponse.next();
  }

  if (getSessionCookie(request, { cookiePrefix: AUTH_COOKIE_PREFIX })) {
    const headers = new Headers(request.headers);
    headers.set(CURRENT_PATH_HEADER, `${pathname}${search}`);
    return NextResponse.next({ request: { headers } });
  }

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Connexion requise." }, { status: 401 });
  }

  const url = request.nextUrl.clone();
  url.pathname = "/connexion";
  url.search = "";
  if (pathname !== "/") url.searchParams.set("retour", `${pathname}${search}`);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    // Tout sauf les fichiers statiques de Next, Pyodide (public/pyodide/) et les fichiers publics à extension.
    "/((?!_next/static|_next/image|pyodide/|favicon\\.ico|.*\\.(?:png|jpe?g|gif|svg|webp|ico|txt|xml|webmanifest)$).*)",
    // Morceaux de scripts : politique des workers seulement.
    "/_next/static/chunks/:path*",
  ],
};
