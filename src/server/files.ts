import "server-only";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { filePathLang, type FileLang } from "@/engine/game/runActions";
import { MAX_FILE_BYTES, MAX_FILES_PER_USER } from "@/lib/limits";
import type { Db } from "./db/client";
import { userFiles, userLibraryState } from "./db/schema";

export { MAX_FILE_BYTES, MAX_FILES_PER_USER };

export type { FileLang };
export type FileInfo = { path: string; language: FileLang; updatedAt: string; size: number };
export type FileData = { path: string; language: FileLang; content: string; updatedAt: string };

export type FileError = {
  ok: false;
  /** `stale` : la version de base envoyée n'est plus celle du serveur (fichier modifié ailleurs). */
  code: "invalid" | "not_found" | "conflict" | "stale" | "too_large";
  error: string;
};
export type FileResult<T> = ({ ok: true } & T) | FileError;

const err = (code: FileError["code"], error: string): FileError => ({ ok: false, code, error });

/** Chemin d'un script : règles de `filePathLang` (≤ 120 caractères, sans `..` ni segment `.`, `.py`, `.js` ou `.sh`). */
export function validatePath(path: unknown): { ok: true; language: FileLang } | { ok: false; error: string } {
  if (typeof path !== "string" || path.length === 0) return { ok: false, error: "Le chemin du fichier est vide." };
  const language = filePathLang(path);
  if (!language) {
    return {
      ok: false,
      error:
        "Chemin invalide : 120 caractères au maximum (lettres, chiffres, _ . / -), sans « .. », sans « . » seul, sans « / » initial, et terminé par .py, .js ou .sh.",
    };
  }
  return { ok: true, language };
}

export const STALE_MESSAGE = "Ce fichier a été modifié ailleurs.";
const NOT_FOUND_MESSAGE = "Fichier introuvable.";

/**
 * Version d'un fichier : son `updatedAt` (ISO, à la milliseconde), strictement croissant à chaque
 * écriture de contenu et conservé au renommage. Le client renvoie celle sur laquelle porte sa
 * modification ; `base` absente : pas de contrôle.
 */
const isStale = (updatedAt: Date, base: string | undefined) => base !== undefined && updatedAt.getTime() !== Date.parse(base);

const tooLarge = () => err("too_large", `Fichier trop volumineux (${MAX_FILE_BYTES / 1000} Ko au maximum).`);

/** Exemples créés à la première lecture d'une bibliothèque vide. */
export const EXAMPLE_FILES: readonly { path: string; content: string }[] = [
  {
    path: "exemples/bonjour.py",
    content: `# Premier script Python de l'Atelier.
# Lance-le avec le bouton « Exécuter » : la sortie s'affiche dans le panneau Sortie.

# print() écrit une ligne dans la sortie.
print("Bonjour depuis CyberLab !")

# input() demande une saisie : tape ta réponse dans le champ qui apparaît.
nom = input("Comment t'appelles-tu ? ")
print("Ravi de te rencontrer,", nom)
`,
  },
  {
    path: "exemples/bonjour.sh",
    content: `#!/bin/bash
# Premier script bash : les commandes du terminal, écrites les unes sous les autres.
# Dans une mission, il est copié dans ~/scripts de ta machine dès que tu l'enregistres.
# Rends-le exécutable une fois (« chmod +x scripts/exemples/bonjour.sh »),
# puis lance-le : « ./scripts/exemples/bonjour.sh Alice » (ou « bash scripts/exemples/bonjour.sh Alice »).

# $1 est le premier argument donné au script ; sans argument, « toi ».
nom=\${1:-toi}
echo "Bonjour, $nom !"

# Une boucle sur des valeurs : chaque tour exécute les commandes entre do et done.
# [ -f … ] teste si le fichier existe ; && lance la suite si oui, || sinon.
for fichier in /etc/passwd /etc/absent; do
  [ -f "$fichier" ] && echo "$fichier existe" || echo "$fichier est absent"
done
`,
  },
  {
    path: "exemples/requete_http.js",
    content: `// Exemple JavaScript : une requête HTTP vers le réseau simulé.
//
// Attention : le réseau simulé n'existe que pendant une mission. Dans l'Atelier,
// ce script affichera une erreur réseau ; lance-le depuis le terminal d'une mission
// (par exemple « node exemples/requete_http.js ») pour voir la vraie réponse.

// fetch() est la version simulée : elle ne sort jamais vers Internet.
// « await » au premier niveau : le script attend la réponse avant de continuer.
const reponse = await fetch("http://10.10.0.10/");
console.log("Statut :", reponse.status);

// On affiche les 5 premières lignes de la page.
const page = await reponse.text();
console.log(page.split("\\n").slice(0, 5).join("\\n"));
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
  if (!row) return err("not_found", NOT_FOUND_MESSAGE);
  return { ok: true, file: { path: row.path, language: row.language, content: row.content, updatedAt: iso(row.updatedAt) } };
}

/**
 * Écrit un fichier. `create` refuse un chemin déjà pris (409) ; `update` ne modifie qu'un fichier
 * existant (404 sinon : jamais recréé après une suppression ou un renommage faits ailleurs) dont la
 * version est `base` (409 `stale` sinon) ; `upsert` crée ou remplace.
 */
export async function writeFile(
  db: Db,
  userId: string,
  path: string,
  content: string,
  { mode = "upsert", base }: { mode?: "upsert" | "create" | "update"; base?: string } = {},
): Promise<FileResult<{ created: boolean; updatedAt: string }>> {
  const v = validatePath(path);
  if (!v.ok) return err("invalid", v.error);
  if (typeof content !== "string") return err("invalid", "Le contenu doit être du texte.");
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) return tooLarge();
  return db.transaction((tx): FileResult<{ created: boolean; updatedAt: string }> => {
    const row = tx
      .select({ updatedAt: userFiles.updatedAt })
      .from(userFiles)
      .where(and(eq(userFiles.userId, userId), eq(userFiles.path, path)))
      .get();
    if (row) {
      if (mode === "create") return err("conflict", "Un fichier porte déjà ce nom.");
      if (isStale(row.updatedAt, base)) return err("stale", STALE_MESSAGE);
      // Strictement croissant : deux écritures dans la même milliseconde ont deux versions distinctes.
      const updatedAt = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
      tx.update(userFiles)
        .set({ content, updatedAt })
        .where(and(eq(userFiles.userId, userId), eq(userFiles.path, path)))
        .run();
      return { ok: true, created: false, updatedAt: iso(updatedAt) };
    }
    if (mode === "update") return err("not_found", NOT_FOUND_MESSAGE);
    const total = tx.select({ n: count() }).from(userFiles).where(eq(userFiles.userId, userId)).get()?.n ?? 0;
    if (total >= MAX_FILES_PER_USER) {
      return err("conflict", `Limite atteinte : ${MAX_FILES_PER_USER} fichiers au maximum. Supprime-en avant d'en créer.`);
    }
    const updatedAt = new Date();
    tx.insert(userFiles).values({ userId, path, content, language: v.language, createdAt: updatedAt, updatedAt }).run();
    return { ok: true, created: true, updatedAt: iso(updatedAt) };
  });
}

/** Renomme un fichier (version `base` exigée si donnée ; la version est conservée). */
export async function renameFile(
  db: Db,
  userId: string,
  from: string,
  to: string,
  base?: string,
): Promise<FileResult<{ path: string; updatedAt: string }>> {
  const a = validatePath(from);
  if (!a.ok) return err("invalid", a.error);
  const b = validatePath(to);
  if (!b.ok) return err("invalid", b.error);
  return db.transaction((tx): FileResult<{ path: string; updatedAt: string }> => {
    const src = tx
      .select({ updatedAt: userFiles.updatedAt })
      .from(userFiles)
      .where(and(eq(userFiles.userId, userId), eq(userFiles.path, from)))
      .get();
    if (!src) return err("not_found", NOT_FOUND_MESSAGE);
    if (isStale(src.updatedAt, base)) return err("stale", STALE_MESSAGE);
    if (from === to) return { ok: true, path: to, updatedAt: iso(src.updatedAt) };
    const taken = tx
      .select({ p: userFiles.path })
      .from(userFiles)
      .where(and(eq(userFiles.userId, userId), eq(userFiles.path, to)))
      .get();
    if (taken) return err("conflict", "Un fichier porte déjà ce nom.");
    tx.update(userFiles)
      .set({ path: to, language: b.language, updatedAt: src.updatedAt })
      .where(and(eq(userFiles.userId, userId), eq(userFiles.path, from)))
      .run();
    return { ok: true, path: to, updatedAt: iso(src.updatedAt) };
  });
}

/** Supprime un fichier (version `base` exigée si donnée ; les exemples ne sont jamais recréés). */
export async function deleteFile(db: Db, userId: string, path: string, base?: string): Promise<FileResult<object>> {
  const v = validatePath(path);
  if (!v.ok) return err("invalid", v.error);
  return db.transaction((tx): FileResult<object> => {
    const row = tx
      .select({ updatedAt: userFiles.updatedAt })
      .from(userFiles)
      .where(and(eq(userFiles.userId, userId), eq(userFiles.path, path)))
      .get();
    if (!row) return err("not_found", NOT_FOUND_MESSAGE);
    if (isStale(row.updatedAt, base)) return err("stale", STALE_MESSAGE);
    tx.delete(userFiles)
      .where(and(eq(userFiles.userId, userId), eq(userFiles.path, path)))
      .run();
    return { ok: true };
  });
}
