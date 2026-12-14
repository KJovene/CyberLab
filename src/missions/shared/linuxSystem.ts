import { installDir } from "../../engine/commands/programs";
import { createDefaultRegistry } from "../../engine/commands/registry";
import type { Vfs } from "../../engine/world/vfs";

/**
 * Programmes d'un système Debian 12 pour les machines du parcours Bases Linux : un fichier exécutable
 * (signature ELF, contenu factice) pour chaque commande simulée, à l'emplacement que donnent `which` et
 * `type` (/usr/bin, /usr/sbin, /usr/local/bin ; sudo et su setuid root), et la fusion de /usr (`/bin` → `usr/bin`, `/sbin` →
 * `usr/sbin`). `ls /usr/bin`, `file /usr/bin/cat` et `/bin/cat` s'accordent ainsi avec `which`. Les
 * missions d'attaque n'en ont pas (leurs mondes restent inchangés).
 */
/** Programmes setuid root d'un Debian 12 (`find / -perm -4000` les liste). */
const SETUID = new Set(["sudo", "su"]);

export function installPrograms(vfs: Vfs, mtime: Date): void {
  const registry = createDefaultRegistry();
  for (const name of registry.names()) {
    const dir = installDir(registry, name);
    if (dir === null) continue;
    const path = `${dir}/${name}`;
    if (vfs.lstat(path) !== null) continue;
    vfs.mkdirp(dir);
    vfs.write(path, `\x7fELF\x02\x01\x01\0\0\0\0\0\0\0\0\0${name}\0`);
    vfs.setAttrs(path, { mode: SETUID.has(name) ? 0o4755 : 0o755, mtime });
  }
  for (const dir of ["/usr", "/usr/bin", "/usr/sbin", "/usr/local", "/usr/local/bin"]) if (vfs.kind(dir) === "dir") vfs.setAttrs(dir, { mtime });
  for (const [link, target] of [["/bin", "usr/bin"], ["/sbin", "usr/sbin"]]) {
    if (vfs.lstat(link) !== null) continue;
    vfs.symlink(target, link);
    vfs.setAttrs(link, { mtime });
  }
}
