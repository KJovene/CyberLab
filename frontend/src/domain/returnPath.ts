/** Chemin interne sans ambiguïté : un seul `/` en tête, ni `\\`, ni blanc, ni caractère de contrôle. */
function isPlainInternalPath(value: string): boolean {
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  return !/[\\\s]/.test(value) && ![...value].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);
}

/**
 * Chemin de retour après connexion : uniquement un chemin interne (`/…`), sinon `/`.
 * Refuse les URL absolues, les chemins « protocol-relative » (`//hote`, `/\\hote`),
 * les barres obliques inverses et les caractères de contrôle ou blancs.
 * Les contrôles sont refaits APRÈS normalisation (`/.//hote` devient `//hote`) et sur
 * le chemin décodé (`/%2e%2e//hote`, `/%5chote`, `/%2F/hote`).
 */
export function safeReturnPath(value: string | string[] | null | undefined): string {
  if (typeof value !== "string" || !isPlainInternalPath(value)) return "/";
  try {
    const base = "http://cyberlab.invalid";
    const url = new URL(value, base);
    if (url.origin !== base) return "/";
    const result = `${url.pathname}${url.search}${url.hash}`;
    if (!isPlainInternalPath(result) || !isPlainInternalPath(decodeURIComponent(url.pathname))) return "/";
    return result;
  } catch {
    return "/";
  }
}

/** Page de connexion ouverte à côté d'une mission en cours : elle renvoie ensuite le joueur à son onglet. */
export const RECONNECT_PATH = "/connexion?reconnexion";

/** Page de connexion qui ramène ensuite à `path`. Un joueur déjà connecté y va directement. */
export function loginPath(path: string): string {
  return `/connexion?retour=${encodeURIComponent(path)}`;
}

/** Comme `loginPath`, mais le formulaire reste affiché : le joueur connecté n'est pas celui qu'il faut. */
export const switchAccountPath = (path: string): string => `${loginPath(path)}&autre-compte`;
