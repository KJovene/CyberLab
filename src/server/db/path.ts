import path from "node:path";

export const DEFAULT_DATABASE_URL = "file:./data/cyberlab.db";

/**
 * Chemin du fichier SQLite à partir de `DATABASE_URL` (`file:./data/x.db`, `file:/abs/x.db`,
 * chemin simple ou `:memory:`). Les chemins relatifs partent du dossier courant (racine du projet).
 */
export function resolveDatabasePath(url: string | undefined = process.env.DATABASE_URL): string {
  const raw = (url ?? "").trim() || DEFAULT_DATABASE_URL;
  const withoutScheme = raw.startsWith("file:") ? raw.slice("file:".length) : raw;
  if (withoutScheme === ":memory:") return withoutScheme;
  // Chemin choisi à l'exécution : ne pas tracer tout le projet au build.
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), withoutScheme);
}

/** Dossier des migrations générées par drizzle-kit (commitées). */
export const MIGRATIONS_FOLDER = path.join(process.cwd(), "drizzle");
