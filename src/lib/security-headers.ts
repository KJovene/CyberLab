/**
 * En-têtes de sécurité, partagés par `next.config.ts` (posés au build) et `src/proxy.ts` (posés à
 * l'exécution). Module pur : importé par la configuration de Next et par le proxy.
 */

type Header = { key: string; value: string };

/** Toutes les réponses : pas de reniflage de type, pas d'affichage dans un cadre, référent limité au site. */
export const SECURITY_HEADERS: Header[] = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  // Pages : jamais dans un cadre. Remplacée par la politique des workers sur leurs scripts.
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
];

/**
 * HSTS : le navigateur n'utilise plus que HTTPS pour ce domaine pendant un an. Sans `includeSubDomains`
 * ni `preload` : les autres sous-domaines du domaine parent ne sont pas forcément servis par ce site.
 */
export const HSTS: Header = { key: "Strict-Transport-Security", value: "max-age=31536000" };

/**
 * En-têtes de toutes les réponses : HSTS en production seulement (`NODE_ENV` du build, `production` pour
 * `next build`) ; en développement le site est servi en `http://localhost`.
 */
export function securityHeaders(nodeEnv: string | undefined): Header[] {
  return nodeEnv === "production" ? [...SECURITY_HEADERS, HSTS] : SECURITY_HEADERS;
}

/** Origine (`https://hôte[:port]`) d'une URL http(s), ou `null` si elle est absente ou invalide. */
export function publicOrigin(url: string | undefined): string | null {
  const value = url?.trim();
  if (!value) return null;
  try {
    const { protocol, origin } = new URL(value);
    return protocol === "https:" || protocol === "http:" ? origin : null;
  } catch {
    return null;
  }
}

/**
 * Politique des scripts de workers (le point d'entrée d'un worker fixe sa politique) : le code du
 * joueur ne peut charger de script que depuis `/_next/static/` et `/pyodide/`, ni contacter autre
 * chose que `/pyodide/` (un `import()` de `/api/auth/get-session`, cookie de session compris, est
 * refusé). Restreindre un chemin exige un hôte : `origin` est l'origine publique (`BETTER_AUTH_URL`) ;
 * sans elle (développement), repli sur `'self'`, sans restriction de chemin.
 * `unsafe-eval` : le code JS du joueur est évalué ; `wasm-unsafe-eval` : Pyodide compile son WebAssembly.
 * Un import de module JSON relève de `connect-src` sous Chromium et de `worker-src` sous WebKit
 * (depuis un worker) : `worker-src 'none'` est donc aussi une barrière, pas seulement l'interdiction
 * de sous-workers (voir e2e/runtime.spec.ts).
 * Sans effet sur les scripts chargés par les pages (une CSP ne s'applique qu'à un document ou un worker).
 */
export function workerScriptCsp(origin: string | null): string {
  const scripts = origin ? `${origin}/_next/static/ ${origin}/pyodide/` : "'self'";
  const connect = origin ? `${origin}/pyodide/` : "'self'";
  return [
    "default-src 'none'",
    `script-src ${scripts} 'unsafe-eval' 'wasm-unsafe-eval'`,
    `connect-src ${connect}`,
    "font-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
  ].join("; ");
}
