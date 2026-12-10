import { VfsError, vfsMessage, type VfsErrorCode } from "../world/vfs";
import type { CommandContext, CommandResult } from "./types";

/** Outils partagés des commandes de fichiers (`files.ts`, `copy.ts`, `find.ts`, `fileinfo.ts`, `filetype.ts`). */

export const lines = (l: string[]) => l.join("\n");
export const fail = (stderr: string, exitCode = 1): CommandResult => ({ stdout: "", stderr, exitCode });
/** Résultat d'une commande qui continue après une erreur : code 1 s'il y en a eu. */
export const finish = (errors: string[], stdout = ""): CommandResult => ({ stdout, stderr: errors.join("\n"), exitCode: errors.length > 0 ? 1 : 0 });
/** Chemin absolu d'un élément d'un dossier absolu. */
export const join = (dir: string, name: string) => (dir === "/" ? `/${name}` : `${dir}/${name}`);
/** Chemin affiché d'un élément d'un dossier (`d/f`, `d/` + `f` → `d/f`). */
export const joinShown = (dir: string, name: string) => (dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`);
/** Dossier d'un chemin absolu normalisé. */
export const parentOf = (abs: string) => abs.slice(0, abs.lastIndexOf("/")) || "/";

/** Dernier composant d'un chemin écrit (`a/b/` → `b`, `/` → `/`, `` → ``). */
export function baseName(path: string): string {
  const n = path.replace(/\/+$/, "");
  if (n === "") return path === "" ? "" : "/";
  return n.slice(n.lastIndexOf("/") + 1);
}

/** Système de fichiers, identité et résolution des chemins de la commande. */
export function tools(ctx: CommandContext) {
  const { host, session } = ctx;
  return { vfs: host.vfs, cred: session.cred, abs: (p: string) => host.vfs.resolve(session.cwd, p, session.home) };
}

/** Message d'une erreur du VFS ; les autres erreurs remontent. */
export function reason(e: unknown): string {
  if (!(e instanceof VfsError)) throw e;
  return vfsMessage(e.code);
}

/**
 * Opérande écrit avec un `/` final : comme pour le noyau, il doit désigner un dossier (liens suivis).
 * `null` s'il en désigne un (ou sans `/` final) ; sinon `ENOTDIR` (absent ou pas un dossier) ou l'erreur
 * d'accès.
 */
export function slashError(ctx: CommandContext, path: string, abs: string): VfsErrorCode | null {
  if (!path.endsWith("/") || abs === "/") return null;
  const { vfs, cred } = tools(ctx);
  try {
    return vfs.inspect(abs, { cred, follow: true }).kind === "dir" ? null : "ENOTDIR";
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    return e.code === "ENOENT" ? "ENOTDIR" : e.code;
  }
}

/** Écriture qui atteint un fichier spécial (`/dev/null`, aussi par un lien) : aucun événement de fichier. */
export function isDevice(ctx: CommandContext, abs: string): boolean {
  const { vfs, cred } = tools(ctx);
  return vfs.stat(abs, cred)?.device !== undefined;
}
