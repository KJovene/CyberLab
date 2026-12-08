import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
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

/**
 * Secret de développement, public (il est dans le dépôt) : n'a de valeur qu'en local.
 * En production, `BETTER_AUTH_SECRET` est obligatoire et ce secret est refusé.
 */
const DEV_ONLY_SECRET = "cyberlab-dev-only-secret--never-use-in-production";
const MIN_SECRET_LENGTH = 32;

type Env = Partial<Record<"NODE_ENV" | "BETTER_AUTH_SECRET" | "AUTH_RATE_LIMIT", string>>;

const warned = globalThis as unknown as { __cyberlabDevSecretWarned?: boolean };

/** Secret de signature des cookies (P4-R2). Lève une erreur en production s'il manque ou s'il est faible. */
export function getAuthSecret(env: Env = process.env): string {
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (env.NODE_ENV === "production") {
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
 * Limitation des tentatives : toujours active en production. Hors production, `AUTH_RATE_LIMIT=off`
 * la désactive (tests de bout en bout qui créent un compte par test depuis la même adresse).
 */
export function isRateLimitEnabled(env: Env = process.env): boolean {
  return env.NODE_ENV === "production" || env.AUTH_RATE_LIMIT !== "off";
}

type AuthOptions = { secret?: string; baseURL?: string; rateLimit?: boolean };

export function createAuth(db: Db, options: AuthOptions = {}) {
  return betterAuth({
    appName: "CyberLab",
    baseURL: options.baseURL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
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
      }),
    ],
    hooks: {
      // Le plugin rend le pseudo facultatif : CyberLab l'exige à l'inscription.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email" && typeof ctx.body?.username !== "string") {
          throw new APIError("BAD_REQUEST", { code: "USERNAME_REQUIRED", message: "Username is required" });
        }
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
