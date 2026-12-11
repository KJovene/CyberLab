import type { Vfs } from "../world/vfs";
import type { CommandRegistry } from "./registry";

/**
 * Programmes simulés et leur emplacement. Les commandes du moteur ne sont pas des fichiers du monde : elles
 * sont « installées » virtuellement dans /usr/bin (fusion de /usr de Debian 12 : /bin est /usr/bin),
 * /usr/sbin ou /usr/local/bin. `which`, `type`, un chemin absolu (`/usr/bin/cat f`), `sudo` (règles écrites
 * avec le chemin du programme) et `find -exec`/`xargs` utilisent tous ces mêmes emplacements.
 */

/** Commandes internes du shell : elles n'existent pas en tant que programmes (`sudo cd`, `find -exec cd` échouent). */
export const SHELL_ONLY = new Set(["cd", "export", "unset", "set", "exit", "history", "umask", "type", "source", "."]);

/** Commandes internes de bash 5.2. */
export const BASH_BUILTINS = new Set(
  "alias bg bind break builtin caller cd command compgen complete compopt continue declare dirs disown echo enable eval exec exit export false fc fg getopts hash help history jobs kill let local logout mapfile popd printf pushd pwd read readarray readonly return set shift shopt source suspend test times trap true type typeset ulimit umask unalias unset wait . : [".split(
    " ",
  ),
);

/** Commandes internes qui existent aussi comme programmes (`/usr/bin/echo`). */
const ALSO_PROGRAMS = new Set(["echo", "printf", "pwd", "test", "[", "true", "false", "kill"]);
/** Programmes rangés dans /usr/sbin ; les commandes du jeu dans /usr/local/bin. */
const SBIN = new Set(["ifconfig"]);
const LOCAL = new Set(["submit", "hint"]);

/** Dossier d'installation d'une commande simulée (`null` : commande interne seulement, ou inconnue). */
export function installDir(registry: CommandRegistry, name: string): string | null {
  if (!registry.get(name) || SHELL_ONLY.has(name) || (BASH_BUILTINS.has(name) && !ALSO_PROGRAMS.has(name))) return null;
  return SBIN.has(name) ? "/usr/sbin" : LOCAL.has(name) ? "/usr/local/bin" : "/usr/bin";
}

/** Fusion de /usr (Debian 12) : /bin et /sbin sont /usr/bin et /usr/sbin. */
export const mergedDir = (dir: string) => (dir === "/bin" ? "/usr/bin" : dir === "/sbin" ? "/usr/sbin" : dir);

/**
 * Commande simulée désignée par un chemin (`/usr/bin/cat`, `/bin/chmod`, `../../usr/bin/cat` depuis `cwd`) :
 * son nom, ou `null` (pas un chemin, pas l'emplacement d'une commande simulée, ou un script du monde à cet
 * endroit). Un fichier ELF à cet endroit est le programme installé (`installPrograms` des mondes Linux).
 */
export function programAt(registry: CommandRegistry, vfs: Vfs, cwd: string, home: string, name: string): string | null {
  if (!name.includes("/") || name.endsWith("/")) return null;
  const abs = vfs.resolve(cwd, name, home);
  const slash = abs.lastIndexOf("/");
  const base = abs.slice(slash + 1);
  if (installDir(registry, base) !== mergedDir(abs.slice(0, slash) || "/")) return null;
  try {
    // Absent du monde (emplacement virtuel), ou le programme lui-même (fichier ELF installé par le monde).
    const info = vfs.stat(abs);
    if (info === null) return base;
    return info.kind === "file" && vfs.read(abs).startsWith("\x7fELF") ? base : null;
  } catch {
    return base;
  }
}
