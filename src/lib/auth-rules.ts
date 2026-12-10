/**
 * Règles partagées entre le serveur, le proxy et les formulaires (aucune dépendance serveur).
 */

/** Préfixe des cookies Better Auth (`cyberlab.session_token`…). */
export const AUTH_COOKIE_PREFIX = "cyberlab";

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 24;
const USERNAME_PATTERN = /^[A-Za-z0-9_-]+$/;

export function isValidUsername(username: string): boolean {
  return (
    username.length >= USERNAME_MIN_LENGTH &&
    username.length <= USERNAME_MAX_LENGTH &&
    USERNAME_PATTERN.test(username)
  );
}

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
