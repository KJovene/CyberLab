import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

const timestamps = {
  createdAt: integer("created_at", { mode: "timestamp_ms" }).default(now).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .default(now)
    .$onUpdate(() => new Date())
    .notNull(),
};

// --- Tables Better Auth (noms de modèles attendus par l'adaptateur Drizzle) ---

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).default(false).notNull(),
  image: text("image"),
  /** Pseudo normalisé (minuscules), unique : sert à l'unicité. */
  username: text("username").notNull().unique(),
  /** Pseudo tel que saisi, affiché dans l'interface. */
  displayUsername: text("display_username"),
  ...timestamps,
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
    scope: text("scope"),
    /** Empreinte scrypt du mot de passe (jamais le mot de passe en clair). */
    password: text("password"),
    ...timestamps,
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    ...timestamps,
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

// --- Progression (logique : tâche 3) ---

/** Partie en cours ou terminée : la liste ordonnée des actions du joueur, rejouable par le moteur. */
export const missionRuns = sqliteTable(
  "mission_runs",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    missionId: text("mission_id").notNull(),
    /** `SavedAction[]` sérialisé en JSON (format décrit par `schemaVersion`). */
    actions: text("actions").notNull().default("[]"),
    /** Version du format de `actions` (1 : liste d'objets `{ type, ... }`). */
    schemaVersion: integer("schema_version").notNull().default(1),
    done: integer("done").notNull().default(0),
    total: integer("total").notNull().default(0),
    captured: integer("captured", { mode: "boolean" }).notNull().default(false),
    hintsUsed: integer("hints_used").notNull().default(0),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.missionId] })],
);

/** Meilleur résultat acquis sur une mission (conservé quand on recommence). */
export const missionProgress = sqliteTable(
  "mission_progress",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    missionId: text("mission_id").notNull(),
    firstCompletedAt: integer("first_completed_at", { mode: "timestamp_ms" }).notNull(),
    bestBaseXp: integer("best_base_xp").notNull().default(0),
    /** Identifiants des chemins trouvés (union de toutes les parties), en JSON. */
    pathsFound: text("paths_found").notNull().default("[]"),
    /** Une correction a été validée (union de toutes les parties). */
    fixValidated: integer("fix_validated", { mode: "boolean" }).notNull().default(false),
    /** Le correctif de référence avait été affiché avant la validation retenue (meilleure validation gardée). */
    fixRevealedBeforeValidation: integer("fix_revealed_before_validation", { mode: "boolean" }).notNull().default(false),
    /** Meilleur nombre de renforcements validés. */
    hardeningCount: integer("hardening_count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.missionId] })],
);

// --- Bibliothèque de scripts (Atelier) ---

/** Script du joueur (jamais exécuté côté serveur). Clé `(userId, path)`. */
export const userFiles = sqliteTable(
  "user_files",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    content: text("content").notNull().default(""),
    // Pas de contrainte en base (texte) : ajouter un langage ne demande pas de migration.
    language: text("language", { enum: ["python", "js", "bash"] }).notNull(),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.userId, t.path] })],
);

/** Marque les comptes dont la bibliothèque a reçu ses exemples (jamais recréés après suppression). */
export const userLibraryState = sqliteTable("user_library_state", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  examplesSeededAt: integer("examples_seeded_at", { mode: "timestamp_ms" }).notNull(),
});

// --- Paramètres du compte ---

/** Préférences d'affichage du joueur (suivent le compte d'un appareil à l'autre). Une ligne au plus par compte. */
export const userSettings = sqliteTable("user_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /** Identifiant de thème (`src/lib/themes.ts`) ; une valeur inconnue est lue comme le thème par défaut. */
  theme: text("theme").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .default(now)
    .$onUpdate(() => new Date())
    .notNull(),
});
