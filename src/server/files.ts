import "server-only";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { scriptPathLang, type ScriptLang } from "@/engine/game/runActions";
import { MAX_FILE_BYTES, MAX_FILES_PER_USER } from "@/lib/limits";
import type { Db } from "./db/client";
import { userFiles, userLibraryState } from "./db/schema";

export { MAX_FILE_BYTES, MAX_FILES_PER_USER };

export type FileLang = ScriptLang;
export type FileInfo = { path: string; language: FileLang; updatedAt: string; size: number };
export type FileData = { path: string; language: FileLang; content: string; updatedAt: string };

export type FileError = {
  ok: false;
  code: "invalid" | "not_found" | "conflict" | "too_large";
  error: string;
};
export type FileResult<T> = ({ ok: true } & T) | FileError;

const err = (code: FileError["code"], error: string): FileError => ({ ok: false, code, error });

/** Chemin d'un script : règles de `scriptPathLang` (≤ 120 caractères, sans `..` ni segment `.`, `.py` ou `.js`). */
export function validatePath(path: unknown): { ok: true; language: FileLang } | { ok: false; error: string } {
  if (typeof path !== "string" || path.length === 0) return { ok: false, error: "Le chemin du fichier est vide." };
  const language = scriptPathLang(path);
  if (!language) {
    return {
      ok: false,
      error:
        "Chemin invalide : 120 caractères au maximum (lettres, chiffres, _ . / -), sans « .. », sans « . » seul, sans « / » initial, et terminé par .py ou .js.",
    };
  }
  return { ok: true, language };
}

const tooLarge = () => err("too_large", `Fichier trop volumineux (${MAX_FILE_BYTES / 1024} Ko au maximum).`);

/** Exemples créés à la première lecture d'une bibliothèque vide. */
export const EXAMPLE_FILES: readonly { path: string; content: string }[] = [
  {
    path: "exemples/bonjour.py",
    content: `# Premier script Python de l'Atelier.
# Lance-le avec le bouton « Exécuter » : la sortie s'affiche en dessous.

# print() écrit une ligne dans la sortie.
print("Bonjour depuis CyberLab !")

# input() demande une saisie : tape ta réponse dans le champ qui apparaît.
nom = input("Comment t'appelles-tu ? ")
print("Ravi de te rencontrer,", nom)
`,
  },
  {
    path: "exemples/requete_http.js",
    content: `// Exemple JavaScript : une requête HTTP vers le réseau simulé.
//
// Attention : le réseau simulé n'existe que pendant une mission. Dans l'Atelier,
// ce script affichera une erreur réseau ; lance-le depuis le terminal d'une mission
// (par exemple « node exemples/requete_http.js ») pour voir la vraie réponse.

async function main() {
  // fetch() est la version simulée : elle ne sort jamais vers Internet.
  const reponse = await fetch("http://10.10.0.10/");
  console.log("Statut :", reponse.status);

  // On affiche les 5 premières lignes de la page.
  const page = await reponse.text();
  console.log(page.split("\\n").slice(0, 5).join("\\n"));
}

main().catch((e) => console.log("Erreur :", String(e)));
`,
  },
];

const iso = (d: Date) => d.toISOString();

/** Crée les exemples une seule fois par compte, si la bibliothèque est encore vide. */
function seedExamplesOnce(db: Db, userId: string): void {
  db.transaction((tx) => {
    const marked = tx.select().from(userLibraryState).where(eq(userLibraryState.userId, userId)).get();
    if (marked) return;
    const total = tx.select({ n: count() }).from(userFiles).where(eq(userFiles.userId, userId)).get()?.n ?? 0;
    if (total === 0) {
      for (const f of EXAMPLE_FILES) {
        const v = validatePath(f.path);
        if (!v.ok) throw new Error(`Exemple invalide : ${f.path}`);
        tx.insert(userFiles).values({ userId, path: f.path, content: f.content, language: v.language }).run();
      }
    }
    tx.insert(userLibraryState).values({ userId, examplesSeededAt: new Date() }).run();
  });
}

/** Fichiers de l'utilisateur, triés par chemin (exemples créés à la première lecture d'une bibliothèque vide). */
export async function listFiles(db: Db, userId: string): Promise<FileInfo[]> {
  seedExamplesOnce(db, userId);
  return db
    .select({
      path: userFiles.path,
      language: userFiles.language,
      updatedAt: userFiles.updatedAt,
      size: sql<number>`length(cast(${userFiles.content} as blob))`,
    })
    .from(userFiles)
    .where(eq(userFiles.userId, userId))
    .orderBy(asc(userFiles.path))
    .all()
    .map((r) => ({ path: r.path, language: r.language, updatedAt: iso(r.updatedAt), size: r.size }));
}

export async function readFile(db: Db, userId: string, path: string): Promise<FileResult<{ file: FileData }>> {
  const v = validatePath(path);
  if (!v.ok) return err("invalid", v.error);
  const row = db
    .select()
    .from(userFiles)
    .where(and(eq(userFiles.userId, userId), eq(userFiles.path, path)))
    .get();
  if (!row) return err("not_found", "Fichier introuvable.");
  return { ok: true, file: { path: row.path, language: row.language, content: row.content, updatedAt: iso(row.updatedAt) } };
}

/** Crée ou remplace un fichier. `mode: "create"` refuse un chemin déjà pris (409). */
export async function writeFile(
  db: Db,
  userId: string,
  path: string,
  content: string,
  mode: "upsert" | "create" = "upsert",
): Promise<FileResult<{ created: boolean }>> {
  const v = validatePath(path);
  if (!v.ok) return err("invalid", v.error);
  if (typeof content !== "string") return err("invalid", "Le contenu doit être du texte.");
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) return tooLarge();
  return db.transaction((tx): FileResult<{ created: boolean }> => {
    const exists = tx
      .select({ p: userFiles.path })
      .from(userFiles)
      .where(and(eq(userFiles.userId, userId), eq(userFiles.path, path)))
      .get();
    if (exists) {
      if (mode === "create") return err("conflict", "Un fichier porte déjà ce nom.");
      tx.update(userFiles)
        .set({ content })
        .where(and(eq(userFiles.userId, userId), eq(userFiles.path, path)))
        .run();
      return { ok: true, created: false };
    }
    const total = tx.select({ n: count() }).from(userFiles).where(eq(userFiles.userId, userId)).get()?.n ?? 0;
    if (total >= MAX_FILES_PER_USER) {
      return err("conflict", `Limite atteinte : ${MAX_FILES_PER_USER} fichiers au maximum. Supprime-en avant d'en créer.`);
    }
    tx.insert(userFiles).values({ userId, path, content, language: v.language }).run();
    return { ok: true, created: true };
  });
}

export async function renameFile(db: Db, userId: string, from: string, to: string): Promise<FileResult<{ path: string }>> {
  const a = validatePath(from);
  if (!a.ok) return err("invalid", a.error);
  const b = validatePath(to);
  if (!b.ok) return err("invalid", b.error);
  return db.transaction((tx): FileResult<{ path: string }> => {
    const src = tx
      .select({ p: userFiles.path })
      .from(userFiles)
      .where(and(eq(userFiles.userId, userId), eq(userFiles.path, from)))
      .get();
    if (!src) return err("not_found", "Fichier introuvable.");
    if (from === to) return { ok: true, path: to };
    const taken = tx
      .select({ p: userFiles.path })
      .from(userFiles)
      .where(and(eq(userFiles.userId, userId), eq(userFiles.path, to)))
      .get();
    if (taken) return err("conflict", "Un fichier porte déjà ce nom.");
    tx.update(userFiles)
      .set({ path: to, language: b.language })
      .where(and(eq(userFiles.userId, userId), eq(userFiles.path, from)))
      .run();
    return { ok: true, path: to };
  });
}

/** Supprime un fichier (les exemples ne sont jamais recréés). */
export async function deleteFile(db: Db, userId: string, path: string): Promise<FileResult<object>> {
  const v = validatePath(path);
  if (!v.ok) return err("invalid", v.error);
  const r = db
    .delete(userFiles)
    .where(and(eq(userFiles.userId, userId), eq(userFiles.path, path)))
    .run();
  return r.changes === 0 ? err("not_found", "Fichier introuvable.") : { ok: true };
}
