/**
 * Identité d'un processus (utilisateur effectif, groupe principal, groupes supplémentaires) et règles
 * d'accès Unix d'un nœud du système de fichiers : propriétaire, groupe, autres ; root passe outre la
 * lecture et l'écriture, et l'exécution dès qu'un bit `x` est présent (ou pour un dossier), comme Linux.
 */
export type Cred = { uid: number; gid: number; groups: number[]; user: string };

/** Identité de root : celle des services simulés et du code des mondes (`cred` absent). */
export const ROOT: Cred = { uid: 0, gid: 0, groups: [0], user: "root" };

export const S_ISUID = 0o4000;
export const S_ISGID = 0o2000;
export const S_ISVTX = 0o1000;

/** Ce que les règles d'accès lisent d'un nœud. */
export interface Owned {
  kind: "file" | "dir" | "symlink";
  owner: number;
  group: number;
  mode: number;
}

/** Bits `rwx` (0 à 7) qui s'appliquent à `cred` : ceux du propriétaire, du groupe, ou des autres. */
function classBits(node: Owned, cred: Cred): number {
  if (cred.uid === node.owner) return (node.mode >> 6) & 7;
  if (cred.gid === node.group || cred.groups.includes(node.group)) return (node.mode >> 3) & 7;
  return node.mode & 7;
}

export function canRead(node: Owned, cred: Cred): boolean {
  return cred.uid === 0 || (classBits(node, cred) & 4) !== 0;
}

export function canWrite(node: Owned, cred: Cred): boolean {
  return cred.uid === 0 || (classBits(node, cred) & 2) !== 0;
}

/** Exécution d'un fichier, ou traversée d'un dossier. */
export function canExec(node: Owned, cred: Cred): boolean {
  if (cred.uid === 0) return node.kind === "dir" || (node.mode & 0o111) !== 0;
  return (classBits(node, cred) & 1) !== 0;
}

/** Mode affiché par `ls -l` et `stat` : type puis `rwx` (avec `s`/`S`, `t`/`T` pour les bits spéciaux). */
export function modeString(type: "-" | "d" | "l" | "c", mode: number): string {
  const triplet = (bits: number, special: boolean, on: string, off: string) =>
    (bits & 4 ? "r" : "-") + (bits & 2 ? "w" : "-") + (special ? (bits & 1 ? on : off) : bits & 1 ? "x" : "-");
  return (
    type +
    triplet((mode >> 6) & 7, (mode & S_ISUID) !== 0, "s", "S") +
    triplet((mode >> 3) & 7, (mode & S_ISGID) !== 0, "s", "S") +
    triplet(mode & 7, (mode & S_ISVTX) !== 0, "t", "T")
  );
}
