import type { Host } from "./types";
import { VfsError } from "./vfs";

/** Contenu d'un fichier de l'hôte, ou `null` s'il n'existe pas (ou est un dossier). */
export function readText(host: Host, path: string): string | null {
  try {
    return host.vfs.read(path);
  } catch (e) {
    if (e instanceof VfsError) return null;
    throw e;
  }
}
