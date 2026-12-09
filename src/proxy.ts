import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE_PREFIX } from "@/lib/auth-rules";

const PUBLIC_PAGES = new Set(["/connexion", "/inscription"]);
const CURRENT_PATH_HEADER = "x-cyberlab-path";

/**
 * Contrôle optimiste (présence du cookie de session, sans base de données) :
 * - pages : redirection vers `/connexion?retour=<chemin>` ;
 * - `/api/*` (hors `/api/auth/*`) : 401 JSON.
 * La session est ensuite validée côté serveur (`getCurrentUser`/`requireUser`, route handlers).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname === "/api/auth" || pathname.startsWith("/api/auth/") || PUBLIC_PAGES.has(pathname)) {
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
  // Tout sauf les fichiers statiques de Next, Pyodide (public/pyodide/) et les fichiers publics à extension.
  matcher: ["/((?!_next/static|_next/image|pyodide/|favicon\\.ico|.*\\.(?:png|jpe?g|gif|svg|webp|ico|txt|xml)$).*)"],
};
