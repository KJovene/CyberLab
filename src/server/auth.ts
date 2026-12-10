import "server-only";
import { isIP } from "node:net";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { username } from "better-auth/plugins";
import {
  AUTH_COOKIE_PREFIX,
  isValidUsername,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from "@/lib/auth-rules";
import { getDb, type Db } from "./db/client";
import * as schema from "./db/schema";
import { DEV_ONLY_SECRET, E2E_ONLY_SECRET } from "./public-secrets";

const MIN_SECRET_LENGTH = 32;
const DEFAULT_BASE_URL = "http://localhost:3000";

type Env = Partial<
  Record<
    "NODE_ENV" | "BETTER_AUTH_SECRET" | "BETTER_AUTH_URL" | "AUTH_RATE_LIMIT" | "AUTH_IP_HEADERS" | "AUTH_TRUSTED_PROXIES",
    string
  >
>;

const warned = globalThis as unknown as { __cyberlabDevSecretWarned?: boolean };

/**
 * Secret de signature des cookies (P4-R2). Lève une erreur en production s'il manque, s'il est faible
 * ou si c'est l'un des secrets publics du dépôt (développement, tests de bout en bout).
 */
export function getAuthSecret(env: Env = process.env): string {
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (env.NODE_ENV === "production") {
    if (secret === E2E_ONLY_SECRET) {
      throw new Error("BETTER_AUTH_SECRET est le secret public des tests de bout en bout : interdit en production.");
    }
    if (!secret || secret.length < MIN_SECRET_LENGTH || secret === DEV_ONLY_SECRET) {
      throw new Error(
        `BETTER_AUTH_SECRET est obligatoire en production (au moins ${MIN_SECRET_LENGTH} caractères aléatoires, ` +
          "par exemple : openssl rand -base64 32).",
      );
    }
    return secret;
  }
  if (secret) return secret;
  if (!warned.__cyberlabDevSecretWarned && env.NODE_ENV !== "test") {
    warned.__cyberlabDevSecretWarned = true;
    console.warn("[cyberlab] BETTER_AUTH_SECRET absent : secret de développement utilisé (interdit en production).");
  }
  return DEV_ONLY_SECRET;
}

/**
 * URL publique de l'application (`BETTER_AUTH_URL`) : origine de confiance de Better Auth et origine
 * de la CSP des workers. En production, obligatoire, en `https://` (seul `http://localhost` est
 * admis, pour essayer un build de production en local) et réduite à une origine : ni chemin (la barre
 * oblique finale est admise), ni paramètres, ni ancre, ni identifiants. Hors production :
 * `http://localhost:3000` par défaut.
 */
export function getAuthBaseUrl(env: Env = process.env): string {
  const value = env.BETTER_AUTH_URL?.trim();
  if (env.NODE_ENV !== "production") return value || DEFAULT_BASE_URL;
  const expected =
    "l'origine publique du site, en https://, sans chemin, paramètres ni ancre " +
    "(par exemple https://cyberlab.example ; seul http://localhost est admis en http)";
  if (!value) {
    throw new Error(`BETTER_AUTH_URL est absente : obligatoire en production, ${expected}.`);
  }
  let url: URL | null = null;
  try {
    url = new URL(value);
  } catch {}
  const allowed =
    url &&
    (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost")) &&
    url.pathname === "/" &&
    !/[?#]/.test(value) &&
    !url.username &&
    !url.password;
  if (!allowed) {
    throw new Error(`BETTER_AUTH_URL est invalide : attendu ${expected}. Valeur reçue : ${JSON.stringify(value)}.`);
  }
  return value;
}

/**
 * Limitation des tentatives : toujours active en production. Hors production, `AUTH_RATE_LIMIT=off`
 * la désactive (tests de bout en bout qui créent un compte par test depuis la même adresse).
 */
export function isRateLimitEnabled(env: Env = process.env): boolean {
  return env.NODE_ENV === "production" || env.AUTH_RATE_LIMIT !== "off";
}

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

function isIpOrCidr(value: string): boolean {
  const [ip, prefix, ...rest] = value.split("/");
  const version = isIP(ip);
  if (!version || rest.length > 0) return false;
  if (prefix === undefined) return true;
  return /^\d+$/.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128);
}

export type IpAddressOptions = { ipAddressHeaders?: string[]; trustedProxies?: string[] };

/**
 * Adresse IP des clients pour la limitation des tentatives (`advanced.ipAddress`).
 * - `AUTH_IP_HEADERS` : en-têtes à lire, dans l'ordre ; uniquement des en-têtes que le proxy
 *   frontal REMPLACE (ex. `x-real-ip` posé par Traefik/Coolify, `cf-connecting-ip`).
 * - `AUTH_TRUSTED_PROXIES` : IP/CIDR des proxys qui AJOUTENT à `X-Forwarded-For` ;
 *   la chaîne est lue de droite à gauche jusqu'à la première adresse non fiable.
 * Sans configuration : `x-forwarded-for` à valeur unique (défaut Better Auth) — contournable
 * si le serveur est exposé directement (voir `.env.example`).
 */
export function ipAddressOptions(env: Env = process.env): IpAddressOptions {
  const headers = list(env.AUTH_IP_HEADERS).map((h) => h.toLowerCase());
  const proxies = list(env.AUTH_TRUSTED_PROXIES);
  const invalid = proxies.filter((p) => !isIpOrCidr(p));
  if (invalid.length > 0) {
    throw new Error(`AUTH_TRUSTED_PROXIES contient des valeurs invalides (IP ou CIDR attendus) : ${invalid.join(", ")}`);
  }
  return {
    ...(headers.length > 0 ? { ipAddressHeaders: headers } : {}),
    ...(proxies.length > 0 ? { trustedProxies: proxies } : {}),
  };
}

type AuthOptions = { secret?: string; baseURL?: string; rateLimit?: boolean; ipAddress?: IpAddressOptions };

/** Seule la casse peut différer entre le pseudo affiché et le pseudo. */
function displayUsernameMatches(displayUsername: unknown, username: unknown): boolean {
  return (
    typeof displayUsername === "string" &&
    typeof username === "string" &&
    isValidUsername(displayUsername) &&
    displayUsername.toLowerCase() === username.toLowerCase()
  );
}

export function createAuth(db: Db, options: AuthOptions = {}) {
  return betterAuth({
    appName: "CyberLab",
    baseURL: options.baseURL ?? getAuthBaseUrl(),
    secret: options.secret ?? getAuthSecret(),
    database: drizzleAdapter(db, { provider: "sqlite", schema }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      autoSignIn: true,
    },
    plugins: [
      username({
        minUsernameLength: USERNAME_MIN_LENGTH,
        maxUsernameLength: USERNAME_MAX_LENGTH,
        usernameValidator: isValidUsername,
        displayUsernameValidator: isValidUsername,
      }),
      // Toujours en dernier : relaie vers `cookies()` de Next les Set-Cookie émis par `auth.api.*`
      // (session prolongée par `getSession` dans un route handler). Sans lui, la session était
      // prolongée en base mais pas dans le navigateur, qui la perdait 7 jours après la connexion.
      nextCookies(),
    ],
    // Inutilisés en V1 ; `/update-user` permettrait de changer pseudo affiché, nom ou image.
    disabledPaths: ["/update-user", "/is-username-available", "/sign-in/username"],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") return;
        const body = ctx.body as Record<string, unknown> | undefined;
        // Le plugin rend le pseudo facultatif : CyberLab l'exige.
        if (!body || typeof body.username !== "string") {
          throw new APIError("BAD_REQUEST", { code: "USERNAME_REQUIRED", message: "Username is required" });
        }
        // Le pseudo affiché ne peut différer du pseudo que par la casse (pas d'usurpation).
        if (body.displayUsername !== undefined && !displayUsernameMatches(body.displayUsername, body.username)) {
          throw new APIError("BAD_REQUEST", { code: "INVALID_DISPLAY_USERNAME", message: "Display username is invalid" });
        }
        // Champs libres de Better Auth : `name` reprend le pseudo affiché, pas d'image.
        body.displayUsername ??= body.username;
        body.name = body.displayUsername;
        delete body.image;
      }),
    },
    rateLimit: {
      enabled: options.rateLimit ?? isRateLimitEnabled(),
      // Règle générale ; connexion et inscription gardent la règle stricte de Better Auth (3 / 10 s par adresse).
      window: 60,
      max: 100,
    },
    advanced: {
      cookiePrefix: AUTH_COOKIE_PREFIX,
      useSecureCookies: process.env.NODE_ENV === "production",
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax" },
      ipAddress: options.ipAddress ?? ipAddressOptions(),
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { __cyberlabAuth?: Auth };

/**
 * Instance de l'application, créée au premier usage (et non à l'import) : `next build`
 * n'ouvre ni la base ni ne lit le secret.
 */
export function getAuth(): Auth {
  globalForAuth.__cyberlabAuth ??= createAuth(getDb());
  return globalForAuth.__cyberlabAuth;
}
