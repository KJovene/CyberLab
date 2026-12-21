/** Suites d'opérations sur les fichiers : une suite, un sujet. */
import type { FileSuite, OperationCall, TextSpec, UserName } from "./record";

const suite = (name: string, covers: string, operations: OperationCall[]): FileSuite => ({ name, covers, operations });

/** Les opérations telles que les fait un utilisateur. */
const as = (who: UserName) => ({
  write: (path: TextSpec, content: TextSpec, mode?: string): OperationCall => ({ name: "write", arguments: { path, content, ...(mode && { mode }) }, who }),
  append: (path: TextSpec, content: TextSpec): OperationCall => ({ name: "write", arguments: { path, content, append: true }, who }),
  mkdir: (path: TextSpec, mode?: string): OperationCall => ({ name: "mkdir", arguments: { path, ...(mode && { mode }) }, who }),
  mkdirp: (path: TextSpec, mode?: string, parentMode?: string): OperationCall => ({
    name: "mkdirp",
    arguments: { path, ...(mode && { mode }), ...(parentMode && { parentMode }) },
    who,
  }),
  touch: (path: TextSpec, mode?: string): OperationCall => ({ name: "touch", arguments: { path, ...(mode && { mode }) }, who }),
  remove: (path: TextSpec): OperationCall => ({ name: "remove", arguments: { path }, who }),
  rmdir: (path: TextSpec): OperationCall => ({ name: "rmdir", arguments: { path }, who }),
  rename: (from: TextSpec, to: TextSpec): OperationCall => ({ name: "rename", arguments: { from, to }, who }),
  symlink: (target: TextSpec, path: TextSpec): OperationCall => ({ name: "symlink", arguments: { target, path }, who }),
  chmod: (path: TextSpec, mode: string): OperationCall => ({ name: "chmod", arguments: { path, mode }, who }),
  chown: (path: TextSpec, owner: number | null, group: number | null, follow?: boolean): OperationCall => ({
    name: "chown",
    arguments: { path, owner, group, ...(follow === undefined ? {} : { follow }) },
    who,
  }),
  utime: (path: TextSpec, mtimeMs: number): OperationCall => ({ name: "utime", arguments: { path, mtimeMs }, who }),
  read: (path: TextSpec): OperationCall => ({ name: "read", arguments: { path }, who }),
  list: (path: TextSpec): OperationCall => ({ name: "list", arguments: { path }, who }),
  stat: (path: TextSpec): OperationCall => ({ name: "stat", arguments: { path }, who }),
  lstat: (path: TextSpec): OperationCall => ({ name: "lstat", arguments: { path }, who }),
  realpath: (path: TextSpec): OperationCall => ({ name: "realpath", arguments: { path }, who }),
});
const root = as("root");
const recrue = as("recrue");
const admin = as("admin");
const stagiaire = as("stagiaire");

const usage: OperationCall = { name: "usage", arguments: {}, who: "root" };
const nodeCount: OperationCall = { name: "nodeCount", arguments: {}, who: "root" };
const walkSteps: OperationCall = { name: "walkSteps", arguments: {}, who: "root" };
const pathOfIno = (ino: number): OperationCall => ({ name: "pathOfIno", arguments: { ino }, who: "root" });

/** Dossier personnel de recrue. */
const HOME = [root.mkdirp("/home/recrue"), root.chown("/home/recrue", 1000, 1000)];
const MAX_FILE_SIZE = 256 * 1024;
const times = (n: number, repeat: string, prefix = ""): TextSpec => ({ prefix, repeat, times: n });

export const FILE_SUITES: FileSuite[] = [
  suite("disque-neuf", "ce que contient un disque vide : numéros, droits, /dev/null", [
    root.list("/"), root.stat("/"), root.stat("/tmp"), root.stat("/dev/null"), root.read("/dev/null"), nodeCount, usage, pathOfIno(2), pathOfIno(5), pathOfIno(99),
  ]),
  suite("ecriture", "créer, réécrire, relire ; droits et propriétaire gardés, date changée", [
    ...HOME, recrue.write("/home/recrue/a", "un\n"), recrue.stat("/home/recrue/a"), recrue.chmod("/home/recrue/a", "600"),
    recrue.write("/home/recrue/a", "deux\n"), recrue.read("/home/recrue/a"), recrue.stat("/home/recrue/a"), root.write("/home/recrue/a", "trois\n"),
    recrue.stat("/home/recrue/a"), recrue.write("/home/recrue/b", "", "640"), recrue.stat("/home/recrue/b"),
  ]),
  suite("ajout", "ajouter à la fin ; un ajout vide ne change pas la date mais demande le droit d'écrire", [
    ...HOME, recrue.append("/home/recrue/a", "un\n"), recrue.append("/home/recrue/a", "deux\n"), recrue.read("/home/recrue/a"), recrue.stat("/home/recrue/a"),
    recrue.append("/home/recrue/a", ""), recrue.stat("/home/recrue/a"), recrue.write("/home/recrue/a", ""), recrue.stat("/home/recrue/a"),
    root.write("/home/recrue/r", "x"), recrue.append("/home/recrue/r", ""), usage,
  ]),
  suite("accents-et-tailles", "taille en octets UTF-8, place occupée en caractères", [
    ...HOME, recrue.write("/home/recrue/été", "é€\n"), recrue.stat("/home/recrue/été"), usage, recrue.append("/home/recrue/été", "çà"),
    recrue.stat("/home/recrue/été"), recrue.list("/home/recrue"), recrue.read("/home/recrue/été"), usage,
  ]),
  suite("ecriture-refusee", "dossier absent, dossier à la place du fichier, droits", [
    ...HOME, recrue.write("/home/recrue/absent/a", "x"), recrue.write("/home/recrue", "x"), recrue.write("/", "x"), recrue.write("/etc", "x"),
    recrue.write("/home/recrue/f", "x"), recrue.write("/home/recrue/f/g", "x"), admin.write("/home/recrue/f", "x"), admin.write("/home/recrue/g", "x"),
    admin.append("/home/recrue/f", "x"), root.write("/home/recrue/f", "root"), recrue.read("/home/recrue/f"),
  ]),
  suite("peripherique", "/dev/null, aussi par un lien : rien n'y est gardé", [
    recrue.write("/dev/null", "perdu"), recrue.append("/dev/null", "perdu"), recrue.read("/dev/null"), recrue.stat("/dev/null"),
    recrue.symlink("/dev/null", "/tmp/nul"), recrue.write("/tmp/nul", "perdu"), recrue.read("/tmp/nul"), recrue.lstat("/tmp/nul"), usage, recrue.remove("/dev/null"),
    root.remove("/dev/null"), root.stat("/dev/null"),
  ]),
  suite("creation-de-dossiers", "un seul dossier, déjà là, parent absent, droits, nombre de liens", [
    ...HOME, recrue.mkdir("/home/recrue/d"), recrue.mkdir("/home/recrue/d"), recrue.mkdir("/home/recrue/x/y"), recrue.mkdir("/"), recrue.mkdir("/home/x"),
    recrue.mkdir("/home/recrue/d/e", "700"), recrue.stat("/home/recrue/d"), recrue.stat("/home/recrue/d/e"), recrue.write("/home/recrue/f", ""), recrue.mkdir("/home/recrue/f"),
    recrue.mkdir("/home/recrue/f/g"), recrue.stat("/home/recrue"),
  ]),
  suite("chaine-de-dossiers", "créer tout un chemin : droits du dernier et des intermédiaires, fichier au milieu, lien cassé", [
    ...HOME, recrue.mkdirp("/home/recrue/a/b/c", "700", "711"), recrue.stat("/home/recrue/a"), recrue.stat("/home/recrue/a/b/c"), recrue.mkdirp("/home/recrue/a/b/c"),
    recrue.write("/home/recrue/f", ""), recrue.mkdirp("/home/recrue/f"), recrue.mkdirp("/home/recrue/f/g"), recrue.symlink("nulle-part", "/home/recrue/casse"),
    recrue.mkdirp("/home/recrue/casse"), recrue.mkdirp("/etc/x"), recrue.symlink("a/b", "/home/recrue/lien"), recrue.mkdirp("/home/recrue/lien/d"), recrue.realpath("/home/recrue/lien/d"),
  ]),
  suite("suppression", "fichier, lien (jamais sa cible), dossier, absent, droits du dossier", [
    ...HOME, recrue.write("/home/recrue/a", "xyz"), recrue.symlink("a", "/home/recrue/l"), usage, recrue.remove("/home/recrue/l"), recrue.read("/home/recrue/a"),
    recrue.remove("/home/recrue/a"), usage, recrue.remove("/home/recrue/a"), recrue.mkdir("/home/recrue/d"), recrue.remove("/home/recrue/d"), recrue.remove("/"),
    root.write("/home/recrue/r", "x"), recrue.remove("/home/recrue/r"), root.write("/home/r", "x"), recrue.remove("/home/r"), nodeCount,
  ]),
  suite("suppression-de-dossiers", "vide, plein, racine, fichier, dossier parent interdit", [
    ...HOME, recrue.mkdirp("/home/recrue/d/e"), recrue.rmdir("/home/recrue/d"), recrue.rmdir("/home/recrue/d/e"), recrue.rmdir("/home/recrue/d"), recrue.rmdir("/home/recrue/d"),
    recrue.rmdir("/"), recrue.write("/home/recrue/f", ""), recrue.rmdir("/home/recrue/f"), recrue.rmdir("/home/recrue"), recrue.symlink("/tmp", "/home/recrue/l"), recrue.rmdir("/home/recrue/l"),
    recrue.stat("/home/recrue"),
  ]),
  suite("numeros-de-noeuds", "un numéro n'est jamais réutilisé ; retrouver un nœud par son numéro", [
    recrue.write("/tmp/a", ""), recrue.stat("/tmp/a"), recrue.remove("/tmp/a"), recrue.write("/tmp/a", ""), recrue.stat("/tmp/a"), pathOfIno(6), pathOfIno(7),
    recrue.rename("/tmp/a", "/tmp/b"), pathOfIno(7), recrue.write("/tmp/absent/x", ""), recrue.write("/tmp/c", ""), recrue.stat("/tmp/c"),
  ]),
  suite("renommage", "même dossier, autre dossier, remplacement, sur soi-même, absent", [
    ...HOME, recrue.write("/home/recrue/a", "a"), recrue.rename("/home/recrue/a", "/home/recrue/b"), recrue.read("/home/recrue/b"), recrue.mkdir("/home/recrue/d"),
    recrue.rename("/home/recrue/b", "/home/recrue/d/c"), recrue.stat("/home/recrue/d"), recrue.write("/home/recrue/e", "e"), recrue.rename("/home/recrue/e", "/home/recrue/d/c"),
    recrue.read("/home/recrue/d/c"), usage, recrue.rename("/home/recrue/d/c", "/home/recrue/d/c"), recrue.rename("/home/recrue/x", "/home/recrue/y"),
    recrue.rename("/home/recrue/d/c", "/home/recrue/x/y"), nodeCount,
  ]),
  suite("renommage-de-dossiers", "dans son propre contenu, sur un dossier vide ou plein, sur un fichier, racine", [
    ...HOME, recrue.mkdirp("/home/recrue/a/b"), recrue.write("/home/recrue/a/b/f", "f"), recrue.rename("/home/recrue/a", "/home/recrue/a/b/c"), recrue.rename("/home/recrue/a", "/home/recrue/a"),
    recrue.mkdir("/home/recrue/vide"), recrue.rename("/home/recrue/a", "/home/recrue/vide"), recrue.read("/home/recrue/vide/b/f"), recrue.mkdirp("/home/recrue/p/q"),
    recrue.rename("/home/recrue/vide", "/home/recrue/p"), recrue.write("/home/recrue/f", ""), recrue.rename("/home/recrue/p", "/home/recrue/f"), recrue.rename("/home/recrue/f", "/home/recrue/p"),
    recrue.rename("/", "/tmp/r"), recrue.rename("/tmp", "/"), recrue.stat("/home/recrue"),
  ]),
  suite("renommage-ordre-des-erreurs", "plusieurs raisons de refuser à la fois : laquelle est donnée", [
    ...HOME, root.mkdir("/srv"), root.write("/srv/f", "f"), root.mkdirp("/srv/d/e"), recrue.mkdirp("/home/recrue/d/e"), recrue.write("/home/recrue/f", ""), recrue.rename("/srv/absent", "/absent/x"), recrue.rename("/srv/absent", "/srv/f/x"),
    recrue.rename("/srv/f", "/absent/x"), recrue.rename("/srv/f", "/home/recrue/d"), recrue.rename("/srv/d", "/home/recrue/f"), recrue.rename("/srv/d", "/srv/d/e/x"), recrue.rename("/srv/d", "/home/recrue/d"),
    recrue.rename("/home/recrue/d", "/srv/d"), recrue.rename("/home/recrue/f", "/srv/f"), recrue.rename("/srv/f", "/srv/f"), recrue.rename("/home/recrue/f", "/srv/d"), root.mkdir("/tmp/plein"),
    root.write("/tmp/plein/x", ""), recrue.rename("/home/recrue/d", "/tmp/plein"), recrue.mkdir("/tmp/r", "500"), root.mkdir("/tmp/r/s"), recrue.rename("/tmp/r", "/home/recrue/d"), recrue.rename("/", "/"),
    recrue.rename("/absent", "/"), admin.write("/tmp/a", "a"), recrue.rename("/tmp/a", "/srv/a"), recrue.rename("/srv/f", "/tmp/a"),
  ]),
  suite("renommage-refuse", "droits des deux dossiers, dossier qu'on ne peut pas écrire, bit sticky", [
    ...HOME, root.mkdir("/srv"), root.write("/srv/f", "f"), recrue.rename("/srv/f", "/home/recrue/f"), recrue.write("/home/recrue/g", "g"), recrue.rename("/home/recrue/g", "/srv/g"),
    recrue.mkdir("/home/recrue/d", "555"), recrue.rename("/home/recrue/d", "/home/recrue/e"), recrue.rename("/home/recrue/e", "/tmp/e"), root.rename("/home/recrue/e", "/tmp/e"),
    admin.write("/tmp/a", "a"), recrue.rename("/tmp/a", "/home/recrue/a"), recrue.write("/tmp/r", "r"), recrue.rename("/tmp/r", "/tmp/a"), admin.rename("/tmp/a", "/tmp/z"),
  ]),
  suite("liens", "relatif, absolu, à travers un dossier, taille, chemin réel, dossier interdit", [
    ...HOME, root.mkdir("/etc"), recrue.mkdir("/home/recrue/d"), recrue.write("/home/recrue/d/f", "contenu\n"), recrue.symlink("d/f", "/home/recrue/l"), recrue.symlink("/home/recrue/d", "/home/recrue/ld"),
    recrue.read("/home/recrue/l"), recrue.read("/home/recrue/ld/f"), recrue.stat("/home/recrue/l"), recrue.lstat("/home/recrue/l"), recrue.realpath("/home/recrue/ld/f"),
    recrue.list("/home/recrue/ld"), recrue.symlink("x", "/home/recrue/l"), recrue.symlink("x", "/home/recrue/absent/l"), recrue.symlink("x", "/etc/l"), recrue.symlink("é", "/home/recrue/é"),
    recrue.lstat("/home/recrue/é"),
  ]),
  suite("liens-et-points", "« . » et « .. » dans la cible d'un lien, au-dessus de la racine", [
    ...HOME, recrue.mkdirp("/home/recrue/a/b"), recrue.write("/home/recrue/f", "f"), recrue.symlink("../../f", "/home/recrue/a/b/haut"), recrue.read("/home/recrue/a/b/haut"),
    recrue.symlink("./b/.", "/home/recrue/a/point"), recrue.realpath("/home/recrue/a/point"), recrue.symlink("../../../../../tmp", "/home/recrue/racine"),
    recrue.realpath("/home/recrue/racine"), recrue.symlink("/", "/home/recrue/tout"), recrue.realpath("/home/recrue/tout/home/recrue/f"), recrue.realpath("/home/recrue/tout"),
  ]),
  suite("liens-casses", "lire et écrire à travers un lien cassé, une boucle de liens", [
    ...HOME, recrue.symlink("cible", "/home/recrue/l"), recrue.read("/home/recrue/l"), recrue.lstat("/home/recrue/l"), recrue.stat("/home/recrue/l"), recrue.write("/home/recrue/l", "créée"),
    recrue.read("/home/recrue/cible"), recrue.lstat("/home/recrue/l"), recrue.symlink("b", "/home/recrue/a"), recrue.symlink("a", "/home/recrue/b"), recrue.read("/home/recrue/a"),
    recrue.write("/home/recrue/a", "x"), recrue.touch("/home/recrue/a"), recrue.stat("/home/recrue/a/x"), recrue.remove("/home/recrue/a"), recrue.write("/home/recrue/b", "ok"), recrue.read("/home/recrue/a"),
  ]),
  suite("chaine-de-liens", "40 liens suivis au plus", [
    ...HOME, recrue.write("/home/recrue/l0", "au bout"), ...Array.from({ length: 42 }, (_, i) => recrue.symlink(`l${i}`, `/home/recrue/l${i + 1}`)),
    recrue.read("/home/recrue/l40"), recrue.read("/home/recrue/l41"), recrue.write("/home/recrue/l40", "x"), recrue.write("/home/recrue/l41", "y"), recrue.write("/home/recrue/l42", "z"),
  ]),
  suite("droits-de-lecture", "propriétaire, groupe principal, groupe supplémentaire, autres, root", [
    root.mkdir("/srv"), root.write("/srv/f", "secret", "640"), root.chown("/srv/f", 1001, 1004), admin.read("/srv/f"), stagiaire.read("/srv/f"), recrue.read("/srv/f"), stagiaire.write("/srv/f", "x"),
    root.chmod("/srv/f", "004"), admin.read("/srv/f"), stagiaire.read("/srv/f"), recrue.read("/srv/f"), root.read("/srv/f"), root.chmod("/srv/f", "0"), root.read("/srv/f"), root.write("/srv/f", "y"),
    recrue.stat("/srv/f"),
  ]),
  suite("droits-des-dossiers", "lire (r), traverser (x), écrire (w) dans un dossier", [
    root.mkdir("/srv"), root.mkdir("/srv/d", "711"), root.write("/srv/d/f", "f"), recrue.list("/srv/d"), recrue.read("/srv/d/f"), recrue.stat("/srv/d/f"), recrue.write("/srv/d/g", ""),
    root.chmod("/srv/d", "744"), recrue.list("/srv/d"), recrue.read("/srv/d/f"), recrue.stat("/srv/d/f"), recrue.stat("/srv/d"), root.chmod("/srv/d", "0"), root.list("/srv/d"), root.read("/srv/d/f"),
    recrue.stat("/srv/d/absent"), recrue.write("/srv/d/f/x", ""), recrue.realpath("/srv/d/f"),
  ]),
  suite("dossier-sans-traversee", "écrire (w) sans traverser (x), traverser sans écrire, lire un fichier comme un dossier", [
    root.mkdir("/srv", "777"), recrue.mkdir("/srv/d"), recrue.write("/srv/d/f", "f"), recrue.chmod("/srv/d", "600"), recrue.write("/srv/d/g", "x"), recrue.write("/srv/d/f", "x"), recrue.mkdir("/srv/d/e"),
    recrue.symlink("x", "/srv/d/l"), recrue.remove("/srv/d/f"), recrue.rename("/srv/d/f", "/tmp/f"), recrue.touch("/srv/d/g"), recrue.list("/srv/d"), recrue.stat("/srv/d/f"), recrue.chmod("/srv/d", "300"),
    recrue.write("/srv/d/g", "x"), recrue.list("/srv/d"), recrue.read("/srv/d/g"), recrue.chmod("/srv/d", "500"), recrue.write("/srv/d/h", "x"), recrue.write("/srv/d/g", "y"), recrue.list("/srv/d/g"),
    recrue.list("/srv/d"), recrue.chmod("/srv/d/g", "0"), recrue.list("/srv/d/g"), recrue.read("/srv/d/g"),
  ]),
  suite("changer-les-droits", "réservé au propriétaire et à root ; bits spéciaux ; setgid retiré hors du groupe", [
    ...HOME, recrue.write("/home/recrue/f", ""), recrue.chmod("/home/recrue/f", "4755"), recrue.stat("/home/recrue/f"), admin.chmod("/home/recrue/f", "777"), root.chmod("/home/recrue/f", "17777"),
    recrue.stat("/home/recrue/f"), root.chown("/home/recrue/f", null, 1004), recrue.chmod("/home/recrue/f", "2755"), recrue.stat("/home/recrue/f"), recrue.mkdir("/home/recrue/d"),
    root.chown("/home/recrue/d", null, 1004), recrue.chmod("/home/recrue/d", "2755"), recrue.stat("/home/recrue/d"), recrue.symlink("f", "/home/recrue/l"), recrue.chmod("/home/recrue/l", "600"),
    recrue.lstat("/home/recrue/l"), recrue.chmod("/home/recrue/absent", "600"),
  ]),
  suite("changer-de-proprietaire", "réservé à root ; le propriétaire donne le fichier à un de ses groupes ; setuid et setgid retirés", [
    ...HOME, recrue.write("/home/recrue/f", ""), recrue.chown("/home/recrue/f", 1001, null), recrue.chown("/home/recrue/f", 1000, null), recrue.chown("/home/recrue/f", null, 27), recrue.chown("/home/recrue/f", null, 1004),
    admin.chown("/home/recrue/f", null, null), recrue.stat("/home/recrue/f"), root.chmod("/home/recrue/f", "6755"), root.chown("/home/recrue/f", null, null), recrue.stat("/home/recrue/f"),
    root.chown("/home/recrue/f", 1001, 1001), recrue.stat("/home/recrue/f"), root.chmod("/home/recrue/f", "2745"), root.chown("/home/recrue/f", 1001, null), recrue.stat("/home/recrue/f"),
    recrue.mkdir("/home/recrue/d"), root.chmod("/home/recrue/d", "7775"), root.chown("/home/recrue/d", 1001, 1004), root.stat("/home/recrue/d"),
  ]),
  suite("proprietaire-d-un-lien", "le lien lui-même, ou sa cible", [
    ...HOME, recrue.write("/home/recrue/f", ""), recrue.symlink("f", "/home/recrue/l"), root.chown("/home/recrue/l", 1001, 1001, false), root.lstat("/home/recrue/l"), root.stat("/home/recrue/l"),
    root.chown("/home/recrue/l", 1002, 1002), root.lstat("/home/recrue/l"), root.stat("/home/recrue/l"), root.chown("/home/recrue/absent", 0, 0),
  ]),
  suite("dossier-de-groupe", "bit setgid d'un dossier : le groupe passe aux fichiers et aux sous-dossiers", [
    root.mkdir("/srv", "777"), root.chown("/srv", 1001, 1004), root.chmod("/srv", "2777"), recrue.write("/srv/f", "x"), recrue.stat("/srv/f"), recrue.mkdir("/srv/d"), recrue.stat("/srv/d"),
    recrue.mkdirp("/srv/a/b", "700"), recrue.stat("/srv/a"), recrue.stat("/srv/a/b"), recrue.symlink("f", "/srv/l"), recrue.lstat("/srv/l"), recrue.touch("/srv/t"), recrue.stat("/srv/t"),
  ]),
  suite("dossier-partage", "bit sticky de /tmp : on n'efface que ses propres fichiers", [
    admin.write("/tmp/a", "a", "666"), recrue.write("/tmp/a", "écrit par recrue"), recrue.remove("/tmp/a"), admin.stat("/tmp/a"), admin.mkdir("/tmp/d", "777"), recrue.rmdir("/tmp/d"),
    recrue.write("/tmp/d/r", "r"), admin.remove("/tmp/d/r"), admin.rmdir("/tmp/d"), admin.remove("/tmp/a"), root.chown("/tmp", 1000, 1000), admin.write("/tmp/b", ""), recrue.remove("/tmp/b"),
  ]),
  suite("dates", "touch, date imposée, date des dossiers", [
    ...HOME, recrue.touch("/home/recrue/f", "600"), recrue.stat("/home/recrue/f"), recrue.stat("/home/recrue"), recrue.touch("/home/recrue/f"), recrue.stat("/home/recrue/f"), recrue.stat("/home/recrue"),
    recrue.utime("/home/recrue/f", 1000), recrue.stat("/home/recrue/f"), admin.utime("/home/recrue/f", 2000), admin.touch("/home/recrue/f"), root.chmod("/home/recrue/f", "666"), admin.touch("/home/recrue/f"),
    recrue.stat("/home/recrue/f"), recrue.touch("/home/recrue"), recrue.touch("/"), recrue.touch("/home/x"), recrue.utime("/home/recrue/absent", 0), recrue.chmod("/home/recrue/f", "600"), recrue.stat("/home/recrue/f"),
    recrue.chmod("/home/recrue/f", "400"), recrue.touch("/home/recrue/f"), recrue.stat("/home/recrue/f"), recrue.write("/home/recrue/f", "x"),
  ]),
  suite("noms-et-chemins-trop-longs", "255 octets par nom, moins de 4 096 par chemin et par cible de lien", [
    recrue.write(times(255, "n", "/tmp/"), "x"), recrue.write(times(256, "n", "/tmp/"), "x"), recrue.write(times(127, "é", "/tmp/"), "x"), recrue.write(times(128, "é", "/tmp/"), "x"),
    recrue.stat(times(256, "n", "/tmp/")), recrue.mkdir(times(256, "n", "/tmp/")), recrue.symlink("x", times(256, "n", "/tmp/")), recrue.stat(times(2045, "/x", "/tmp/")), recrue.stat(times(2046, "/x", "/tmp")),
    recrue.stat(times(2050, "/x", "/tmp")), recrue.symlink(times(4095, "c"), "/tmp/l1"), recrue.symlink(times(4096, "c"), "/tmp/l2"), usage,
  ]),
  suite("taille-d-un-fichier", "262 144 caractères au plus, en écriture et en ajout", [
    recrue.write("/tmp/a", times(MAX_FILE_SIZE, "x")), recrue.stat("/tmp/a"), recrue.append("/tmp/a", "x"), recrue.append("/tmp/a", ""), recrue.write("/tmp/a", times(MAX_FILE_SIZE + 1, "x")), recrue.stat("/tmp/a"),
    recrue.write("/tmp/b", times(MAX_FILE_SIZE + 1, "x")), recrue.stat("/tmp/b"), recrue.write("/tmp/c", times(MAX_FILE_SIZE, "é")), recrue.stat("/tmp/c"), usage, recrue.write("/tmp/a", ""), usage,
  ]),
  suite("disque-plein", "4 194 304 caractères par machine ; supprimer libère la place", [
    ...Array.from({ length: 16 }, (_, i) => recrue.write(`/tmp/f${i}`, times(MAX_FILE_SIZE, "x"))), usage, recrue.write("/tmp/g", "x"), recrue.write("/tmp/g", ""), recrue.symlink("a", "/tmp/l"),
    recrue.append("/tmp/g", "x"), recrue.write("/tmp/f0", "abc"), usage, recrue.symlink("a", "/tmp/l"), recrue.remove("/tmp/f1"), usage, recrue.write("/tmp/g", "x"),
    recrue.rename("/tmp/g", "/tmp/f2"), usage,
  ]),
  suite("nombre-de-noeuds", "10 000 fichiers, dossiers et liens au plus par machine", [
    ...[1, 2, 3, 4, 5].map((i) => recrue.mkdirp(times(1990, "/a", `/tmp/${i}`))), nodeCount, recrue.mkdirp(times(41, "/a", "/tmp/6")), nodeCount, recrue.write("/tmp/x", ""), recrue.mkdir("/tmp/y"),
    recrue.symlink("a", "/tmp/z"), recrue.touch("/tmp/x"), recrue.write("/tmp/w", ""), nodeCount, recrue.rmdir(times(41, "/a", "/tmp/6")), recrue.write("/tmp/x", "place retrouvée"), nodeCount,
  ]),
  suite("chemins-parcourus", "travail compté : composants de chemin de l'opération précédente, liens compris", [
    root.mkdirp("/a/b/c"), root.symlink("/a/b", "/a/l"), root.write("/a/f", "f"),
    ...[recrue.stat("/"), recrue.stat("/tmp"), recrue.stat("/a/b/c"), recrue.stat("/a/x/y"), recrue.stat("/a/l/c"), recrue.lstat("/a/l"), recrue.list("/a/l/."), recrue.read("/a/f"), recrue.read("/a/./b/../f")].flatMap(
      (operation) => [operation, walkSteps],
    ),
  ]),
  suite("chemins-particuliers", "barres doublées, « . » et « .. », barre finale", [
    ...HOME, recrue.write("/home//recrue///f", "f"), recrue.read("/home/recrue/f/"), recrue.read("/home/./recrue/../recrue/f"), recrue.stat("/../../home"), recrue.list("/home/recrue/."), recrue.read("/home/recrue/f/.."),
    recrue.stat("/home/recrue/f/."), recrue.read("home/recrue/f"), recrue.stat(""), recrue.read("/home/recrue/absent/../f"),
  ]),
  suite("noms-tries", "ordre d'une liste : majuscules, minuscules, accents, fichiers cachés", [
    ...HOME, ...["b", "a", "B", "é", "z", ".c", "a-b", "a b", "1", "10", "2", "_", "E", "ê"].map((name) => recrue.write(`/home/recrue/${name}`, "")), recrue.list("/home/recrue"),
  ]),
  suite("ecriture-par-un-lien-protege", "le droit qui compte est celui de la cible", [
    root.mkdir("/srv"), root.write("/srv/f", "f"), recrue.symlink("/srv/f", "/tmp/l"), recrue.write("/tmp/l", "x"), recrue.read("/tmp/l"), admin.remove("/tmp/l"), recrue.symlink("/srv/nouveau", "/tmp/m"),
    recrue.write("/tmp/m", "x"), root.write("/tmp/m", "x"), root.lstat("/srv/nouveau"), recrue.touch("/tmp/m"), recrue.symlink("/tmp/absent/x", "/tmp/n"), recrue.write("/tmp/n", ""),
  ]),
];
