// Les imbrications qu'un joueur choisit s'arrêtent à leur limite, avant la fin de la pile du module.
import assert from "node:assert/strict";
import test from "node:test";
import { loadEngine } from "./support/engine.mjs";

const { GameSession } = await loadEngine();
// L'horloge du module est arrêtée : une ligne doit finir d'elle-même, sans être annulée au bout de 3 secondes.
performance.now = () => 0;
const SCRIPTS = "niveau d'imbrication des scripts (bash, ./script, source) limité à 8";
const LEVELS = "niveau d'imbrication (scripts, bash -c, source, $(…), for, xargs, find -exec) limité à 64";
const SUBSTITUTIONS = "niveau d'imbrication des substitutions limité à 8";

/** `leaf` sous `depth` boucles. */
const loops = (depth, leaf) => "for i in 1; do ".repeat(depth) + leaf + "; done".repeat(depth);
/** Le `test` le plus imbriqué, exécuté à chaque niveau. */
const HEAVY = `[ ${"\\( ".repeat(64)}a${" \\)".repeat(64)} ]`;

function play(actions, line) {
  const session = GameSession.restore("initiation", "2026-12-08T13:32:00.000Z", actions);
  const output = session.execute(line);
  session.free();
  return output;
}

for (const [relaunch, limit] of [
  ["bash scripts/a.sh", SCRIPTS],
  ["source scripts/a.sh", SCRIPTS],
  ["cat scripts/a.sh | bash", SCRIPTS],
  [loops(7, "source scripts/a.sh"), SCRIPTS],
  [loops(6, "echo $(source scripts/a.sh)"), SCRIPTS],
  [loops(8, "source scripts/a.sh"), LEVELS],
]) {
  test(`un script qui se relance s'arrête : ${relaunch}`, () => {
    const write = { type: "file-write", path: "a.sh", content: `${HEAVY}\n${relaunch}\n` };
    const { stdout, stderr, exitCode } = play([write], "bash scripts/a.sh");
    assert.ok((stdout + stderr).includes(limit), stdout + stderr);
    assert.equal(exitCode, 1);
  });
}

test("des sudo imbriqués s'arrêtent, sous des boucles aussi", () => {
  const nested = (depth, sudos) => loops(depth, "sudo ".repeat(sudos) + HEAVY.replace(/^\[ | \]$/g, " ").replace(/^/, "test"));
  for (const [depth, sudos] of [[0, 64], [32, 32]]) {
    const { stderr, exitCode } = play(administered(), nested(depth, sudos));
    assert.deepEqual([stderr, exitCode], ["", 0]);
    assert.ok(play(administered(), nested(depth, sudos + 1)).stderr.includes(LEVELS));
  }
});

test("des bash -c imbriqués s'arrêtent", () => {
  const nested = { type: "cmd", line: `export X='bash -c "$X"'` };
  assert.ok(play([nested], 'bash -c "$X"').stderr.includes(SCRIPTS));
});

/** Une commande très courte par ligne, sur `length` caractères au plus. */
const dense = (length) => "\n:".repeat(length / 2);
/** Boucle qui n'exécute rien : seule sa lecture coûte. */
const EMPTY_LOOP = `for i in; do${dense(99_970)}\ndone\n`;
const READING = "travail de lecture des scripts d'une ligne limité à 4194304";
const TOO_LONG = "(CyberLab) script trop long (100000 caractères au plus)";
/** `M` vaut 983 040 caractères, `A` 65 536. */
const LONG = { type: "cmd", line: `A=$'\\n:'; for i in {1..15}; do A=$A$A; done; M=${"$A".repeat(15)}` };
const file = (content) => ({ type: "file-write", path: "f.sh", content });
const export_ = (value) => ({ type: "cmd", line: `export X='bash -c "$X"'"${value}"` });
/** Script qui répète 15 000 fois la même commande. */
const repeated = (command) => file(`for i in {1..1000}; do\n${`${command}\n`.repeat(15)}done\n`);
const EXPORT = { type: "cmd", line: "export M" };
const twoBytes = (count) => ({ type: "cmd", line: `E=é; for i in {1..15}; do E=$E$E; done; export E=${"$E".repeat(count)}` });
const FROM_FILE = { type: "cmd", line: "X=$(cat scripts/f.sh)" };

const WORK = "plus de 100000 fichiers parcourus ou commandes lancées sur cette ligne";
const COMMANDS = "nombre de commandes exécutées par les scripts limité à 10000";
/** Le joueur, resté root, peut lancer `sudo` sans mot de passe ; `more` ajoute à ce que fait root avant. */
const asRoot = (...more) => [
  { type: "cmd", line: "sudo -s" },
  { type: "cmd", line: "recrue" },
  ...more,
  { type: "cmd", line: "echo 'recrue ALL=(ALL:ALL) NOPASSWD: ALL' >> /etc/sudoers" },
];
/** Le même, redevenu simple utilisateur. */
const administered = (...more) => [...asRoot(...more), { type: "cmd", line: "exit" }];
/** Ajoute `count` fois 80 Ko de `text` au fichier `path`, en tant que root. */
const fill = (path, text, count) => [
  { type: "file-write", path: "s.sh", content: text.repeat(Math.floor(80_000 / text.length)) },
  { type: "cmd", line: `for i in {1..${count}}; do cat scripts/s.sh; done >> ${path}` },
];
/** Ajoute au fichier `path`, en tant que root, `text` répété sur `length` caractères, une fois au moins. */
const small = (path, text, length) => [
  { type: "file-write", path: "s.sh", content: text.repeat(Math.max(1, Math.floor(length / text.length))) },
  { type: "cmd", line: `cat scripts/s.sh >> ${path}` },
];
const RULE = "recrue ALL=(root) /usr/bin/id, /usr/bin/w*i\n";
const USER = "invite:x:1001:1001::/home/invite:/bin/bash\n";
const ACCOUNTS = Array.from({ length: 2000 }, (_, i) => `u${i}:x:${3000 + i}:1001::/home/u:/bin/sh\n`).join("");
/** Ajoute à `path` des lignes `nom:x:numéro:reste`, 90 000 caractères au plus, dont les noms ont `length` lettres et le même début. */
const named = (path, length, rest, count = 90_000) => {
  const line = (_, i) => `${`${i}`.padStart(length, "a")}:x:${5000 + i}:${rest}\n`;
  const kept = Math.min(count, Math.floor(90_000 / (length + 9 + rest.length)));
  return small(path, Array.from({ length: kept }, line).join(""), 1);
};
/** Une règle, ou une ligne, dont l'élément `item` est répété sur 80 Ko. */
const listed = (before, item, after) => small("/etc/sudoers", `${before}${item.repeat(Math.floor(80_000 / item.length))}${after}\n`, 1);
/** Chaque écriture oblige `sudo` à tout relire. */
const alternated = (path, command) => repeated(`echo >> ${path}; ${command} > /dev/null 2>&1`);
const NUMBERS = { type: "cmd", line: 'L=$(echo {1..1000}); export L="$L $L $L $L"' };
/** `L` contient mille fois ce mot, `thousands` fois. */
const manyWords = (word, thousands = 4) => ({ type: "cmd", line: `L=$(printf '${word} %.0s' {1..1000}); export L="${"$L ".repeat(thousands)}"` });
/** Tombe presque entre deux nombres représentables : tous ses chiffres comptent. */
const HALFWAY = "1.2345000000000000451097176e-300";
/** Début de noms qui ne diffèrent qu'après 250 lettres, et mille champs qui le portent. */
const SAME = { type: "cmd", line: `export P=${"p".repeat(250)}` };
const FIELDS = { type: "cmd", line: 'F=$(printf "$P%s&" {1..1000}); export F' };
/** `X` contient 3 600 idéogrammes différents, dans le désordre. */
const IDEOGRAMS = Array.from({ length: 9 }, (_, part) => {
  const ideogram = (_, rank) => String.fromCodePoint(0x4e00 + (((part * 400 + rank) * 7_919) % 20_000));
  return { type: "cmd", line: `X=$X${Array.from({ length: 400 }, ideogram).join("")}; export X` };
});
/** Un nom de script de 4 000 caractères, répété à chaque message qu'il cite. */
const LONG_NAME = { type: "cmd", line: "Z=$(printf '%04000d' 0); export Z" };
const CITED = `bash -c 'cat "$X"' "$Z" 2> e`;
const SPACES = { type: "cmd", line: "S=$(printf '%900000s' ''); export S" };
/** `A` vaut 262 144 fois `a/`. */
const STAGES = { type: "cmd", line: "A=a/; for i in {1..18}; do A=$A$A; done; export A" };
const MANY_FILES = { type: "cmd", line: "for i in {1..1000}; do echo > /tmp/f$i; done" };
/** Script qui dépense presque toute la lecture permise, puis répète 10 000 fois `command`. */
const afterReading = (command) => [
  { type: "file-write", path: "v.sh", content: `for i in; do${dense(99_970)}\ndone\n` },
  { type: "file-write", path: "w.sh", content: `for i in {1..24}; do bash scripts/v.sh; done\nfor i in {1..900}; do\n${`${command}\n`.repeat(11)}done\n` },
];
/** Presque toutes les limites d'une ligne l'une après l'autre : lecture, motifs, calculs, puis accolades. */
const EVERY_LIMIT = [
  { type: "cmd", line: "P=a; for i in {1..11}; do P=$P$P; done; export P" },
  { type: "file-write", path: "v.sh", content: `for i in; do${dense(99_970)}\ndone\n` },
  {
    type: "file-write",
    path: "w.sh",
    content: [
      "for i in {1..5}; do bash scripts/v.sh; done",
      'for i in {1..6}; do : "${P#*[a]*[!b]*c}"; done',
      `for i in {1..380}; do ${`: $((1${"+1".repeat(300)})); `.repeat(4)}done`,
      `for i in {1..600}; do\n${`: ${"{a,b}".repeat(8)}\n`.repeat(16)}done`,
    ].join("\n"),
  },
];
const LETTERS = { type: "cmd", line: "W=w; for i in {1..19}; do W=$W$W; done; export W" };
const DIGITS = { type: "cmd", line: "N=$(printf '%0900000d' 0); export N" };
const LONG_PATH = [
  { type: "file-write", path: "s.sh", content: `@include /etc/${"/".repeat(3900)}x\n` },
  { type: "file-write", path: "x.sh", content: "Z = B\n".repeat(98) },
  { type: "cmd", line: "cat scripts/s.sh > /etc/sudoers; cat scripts/x.sh > /etc/x" },
];
const LONG_RUN_AS = [
  { type: "file-write", path: "s.sh", content: `recrue ALL=(${"u,".repeat(1990)}root) ${"/a,".repeat(1200)}/a\n` },
  { type: "cmd", line: "cat scripts/s.sh > /etc/sudoers" },
];
const quiet = (command) => repeated(`${command} > /dev/null 2>&1`);
/** Exporte `X`, fait de `piece` répété 2^doublings fois. */
const doubled = (piece, doublings) => ({ type: "cmd", line: `X=${piece}; for i in {1..${doublings}}; do X=$X$X; done; export X` });
const ONES = doubled("1", 19);
/** Noms de deux caractères, tous différents. */
const NAMES = [..."abcdefghijklmnopqrstuvwxyz"].flatMap((a) => [..."abcdefghijklmnopqrstuvwxyz0123456789"].map((b) => a + b));
/** Exporte `count` milliers de variables. */
const variables = (count) => NAMES.slice(0, count).map((name) => ({ type: "cmd", line: `export ${name}{1..1000}=1` }));
const HIDDEN_FILES = { type: "cmd", line: "for i in {1..900}; do echo > /tmp/.f$i; done" };
/** Lecture dense, motifs et calculs, puis des mots repris de `$Q`, vidés par `${T#*01}`. */
const EVERY_BUDGET = [
  { type: "cmd", line: "P=a; for i in {1..11}; do P=$P$P; done; export P; T=$(printf '%0900000d' 1); export T; Q=$(printf 'a %.0s' {1..1000}); export Q" },
  { type: "file-write", path: "v.sh", content: EMPTY_LOOP },
  {
    type: "file-write",
    path: "w.sh",
    content: [
      "for i in {1..5}; do bash scripts/v.sh; done",
      'for i in {1..6}; do : "${P#*[a]*[!b]*c}"; done',
      `for i in {1..400}; do ${`: $((1${"+1".repeat(300)})); `.repeat(4)}done`,
      "for i in {1..90}; do : ${T#*01}; done",
      `for i in {1..200}; do\n${`: ${"$Q ".repeat(4)}\n`.repeat(20)}done`,
    ].join("\n"),
  },
];

for (const [title, actions, line, expected] of [
  ["sudo", [...administered(), quiet("sudo id")], "bash scripts/f.sh", COMMANDS],
  ["sudo refusé, sans mot de passe", [quiet("sudo id")], "bash scripts/f.sh", COMMANDS],
  ["62 sudo imbriqués", [...administered(), quiet(`${"sudo ".repeat(61)}x`)], "bash scripts/f.sh", WORK],
  ["sudo, règles de 240 Ko", [...administered(...fill("/etc/sudoers", RULE, 3)), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["sudo, règles de 80 Ko", [...administered(...fill("/etc/sudoers", RULE, 1)), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["sudo, 240 Ko de comptes", [...administered(...fill("/etc/passwd", USER, 3)), quiet("sudo id")], "bash scripts/f.sh", COMMANDS],
  ["ps -u, 2 000 comptes", [...administered(...small("/etc/passwd", ACCOUNTS, ACCOUNTS.length)), quiet("ps -u root")], "bash scripts/f.sh", COMMANDS],
  ["sudo, 780 groupes aux noms de 100 lettres", [...administered(...named("/etc/group", 100, "")), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["sudo, 6 000 groupes aux noms de 6 lettres", [...administered(...named("/etc/group", 6, "")), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["ps -u, 88 comptes aux noms de 1 000 lettres", [...administered(...named("/etc/passwd", 1000, "1:::")), quiet("ps -u root")], "bash scripts/f.sh", COMMANDS],
  ["sudo id, 100 groupes de root", [...administered(...named("/etc/group", 6, "root", 100)), quiet("sudo id")], "bash scripts/f.sh", COMMANDS],
  ["sudo id, 4 000 groupes de root", [...administered(...named("/etc/group", 6, "root")), quiet("sudo id")], "bash scripts/f.sh", WORK],
  ["id root, 4 000 groupes", [...administered(...named("/etc/group", 6, "root")), quiet("id root")], "bash scripts/f.sh", WORK],
  ["sudo, règle de 40 000 utilisateurs", [...administered(...listed("", "a,", " b=ALL")), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["sudo, règle de 16 000 parenthèses", [...administered(...listed("recrue ALL=", "(a)/,", "/b")), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["sudo, règle de 40 000 options", [...administered(...listed("Defaults ", "a,", "")), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["sudo, règle continuée sur 40 000 lignes", [...administered(...listed("", "\\\n", "")), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["sudo x $i, règle de 40 000 commandes", [...administered(...listed("recrue ALL=", "/,", "/b")), quiet("sudo x $i")], "bash scripts/f.sh", WORK],
  ["groupe écrit puis sudo, 6 000 groupes", [...asRoot(...named("/etc/group", 6, "")), alternated("/etc/group", "sudo x")], "bash /home/recrue/scripts/f.sh", WORK],
  ["compte écrit puis ps -u, 3 800 comptes", [...asRoot(...named("/etc/passwd", 10, "1:::")), alternated("/etc/passwd", "ps -u root")], "bash /home/recrue/scripts/f.sh", WORK],
  ["règle écrite puis sudo, 40 000 options", [...asRoot(...listed("Defaults ", "a,", "")), alternated("/etc/sudoers", "sudo x")], "bash /home/recrue/scripts/f.sh", WORK],
  ["compte écrit puis sudo, deux grands fichiers",
    [...asRoot(...named("/etc/passwd", 6, "1:::"), ...listed("recrue ALL=", "/,", "/b")), alternated("/etc/passwd", "sudo x")],
    "bash /home/recrue/scripts/f.sh", WORK],
  ["règle écrite puis sudo, fichiers ordinaires", [...asRoot(), alternated("/etc/sudoers", "sudo x")], "bash /home/recrue/scripts/f.sh", COMMANDS],
  ["compte écrit puis sudo, fichiers ordinaires", [...asRoot(), alternated("/etc/passwd", "sudo x")], "bash /home/recrue/scripts/f.sh", COMMANDS],
  ["sudo, règles de 8 Ko de commentaires", [...administered(...small("/etc/sudoers", "#\n", 8000)), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["sudo, règles de 8 Ko de lignes vides", [...administered(...small("/etc/sudoers", "\n", 8000)), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["sudo, règles de 8 Ko", [...administered(...small("/etc/sudoers", RULE, 8000)), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["sudo, règles de 2 Ko", [...administered(...small("/etc/sudoers", RULE, 2000)), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["su refusé", [quiet("su")], "bash scripts/f.sh", COMMANDS],
  ["ps aux", [quiet("ps aux")], "bash scripts/f.sh", COMMANDS],
  ["ps, tubes de 100 commandes", [quiet(Array(100).fill("ps ax").join(" | "))], "bash scripts/f.sh", COMMANDS],
  ["ps -C, 4 000 noms", [NUMBERS, quiet('ps -C "$L"')], "bash scripts/f.sh", WORK],
  ["ps -C, 1 000 noms de même début", [{ type: "cmd", line: `N=$(printf '${"a".repeat(250)}%s,' {1..1000}); export N` }, quiet('ps -C "$N"')], "bash scripts/f.sh", WORK],
  ["kill, 64 cibles", [quiet(`kill${" 99999".repeat(64)}`)], "bash scripts/f.sh", COMMANDS],
  ["kill $$, 64 fois", [quiet(`kill${" $$".repeat(64)}`)], "bash scripts/f.sh", COMMANDS],
  ["kill -9 $$", [quiet("kill -9 $$")], "bash scripts/f.sh", COMMANDS],
  ["kill -l, 4 000 noms", [manyWords("RTMAX-1"), quiet("kill -l $L")], "bash scripts/f.sh", WORK],
  ["ps, 524 288 lettres", [LETTERS, quiet('ps "$W"')], "bash scripts/f.sh", WORK],
  ["ps -p 1, 524 288 lettres", [LETTERS, quiet('ps -p 1 "-$W"')], "bash scripts/f.sh", WORK],
  ["su, option de 900 000 caractères", [DIGITS, quiet('su "-$N"')], "bash scripts/f.sh", COMMANDS],
  ["su, nom de 900 000 caractères", [DIGITS, quiet('su "$N" x')], "bash scripts/f.sh", COMMANDS],
  ["sudo, 100 règles écartées d'un long chemin", [...administered(...LONG_PATH), quiet("sudo id")], "bash scripts/f.sh", WORK],
  ["sudo -l, longue liste d'utilisateurs", [...administered(...LONG_RUN_AS), quiet("sudo -l")], "bash scripts/f.sh", COMMANDS],
  ["bash -c imbriqués, texte de 1 Mo", [LONG, export_("$M")], 'bash -c "$X"', TOO_LONG],
  ["bash -c imbriqués, texte de 64 Ko", [LONG, export_("$A")], 'bash -c "$X"', SCRIPTS],
  ["bash -c répété, texte de 1 Mo", [LONG], 'for i in {1..100}; do bash -c ")$M"; done', TOO_LONG],
  ["… | bash répété, texte de 1 Mo", [LONG], 'for i in {1..5}; do echo ")$M" | bash; done', TOO_LONG],
  ["bash -c répété, texte dense", [file(EMPTY_LOOP), FROM_FILE], 'for i in {1..1000}; do bash -c "$X"; done', READING],
  ["fichier dense de 100 Ko, 1 000 tours", [file(EMPTY_LOOP)], "for i in {1..1000}; do bash scripts/f.sh; done", READING],
  ["$(…) dense, 1 000 tours", [file(`for i in {1..1000}; do : $(${EMPTY_LOOP.slice(0, -300)}\ndone); done`)], "bash scripts/f.sh", READING],
  ["refus de -c répétés", [LONG, EXPORT, repeated('bash -c ")$M"')], "bash scripts/f.sh 2> /dev/null", READING],
  ["refus de -c répétés, é", [twoBytes(15), repeated('bash -c "$E"')], "bash scripts/f.sh 2> /dev/null", READING],
  ["-c répétés, 98 304 é", [twoBytes(3), repeated('bash -c "$E"')], "bash scripts/f.sh 2> /dev/null", READING],
  ["refus de … | bash répétés", [LONG, EXPORT, repeated('echo "$M" | bash')], "bash scripts/f.sh 2> /dev/null", WORK],
  ["mot long hors guillemets", [DIGITS, repeated(": $N")], "bash scripts/f.sh", COMMANDS],
  ["4 000 mots hors guillemets", [NUMBERS, repeated(": $L")], "bash scripts/f.sh", WORK],
  ["900 000 espaces hors guillemets", [SPACES, repeated(": $S")], "bash scripts/f.sh", WORK],
  ["4 000 mots substitués", [NUMBERS, repeated(": $(echo $L)")], "bash scripts/f.sh", WORK],
  ["long argument cité par cat", [DIGITS, repeated('cat "$N"')], "bash scripts/f.sh 2> e > s", WORK],
  ["long nom de commande", [DIGITS, repeated('"$N"')], "bash scripts/f.sh 2> e > s", WORK],
  ["chemin de 260 000 étages", [STAGES, repeated("cat $A")], "bash scripts/f.sh 2> /dev/null", WORK],
  ["long nom exporté", [DIGITS, repeated('export "$N"')], "bash scripts/f.sh > /dev/null 2>&1", COMMANDS],
  ["long nombre de printf", [DIGITS, repeated('printf %d "$N"')], "bash scripts/f.sh > /dev/null", WORK],
  ["printf de 4 000 mots", [NUMBERS, repeated('printf "%1000s" $L')], "bash scripts/f.sh > /dev/null", WORK],
  ["echo -e d'un long texte", [LONG, EXPORT, repeated('echo -e "$M"')], "bash scripts/f.sh > /dev/null", WORK],
  ["long texte dans un tube", [DIGITS, repeated('echo "$N" | cat')], "bash scripts/f.sh > /dev/null", COMMANDS],
  ["8 groupes d'accolades", [repeated(`: ${"{a,b}".repeat(8)}`)], "bash scripts/f.sh", WORK],
  ["suites d'accolades", [repeated(": {1..10}{1..10}{1..10}")], "bash scripts/f.sh", WORK],
  ["accolades et 1 200 morceaux", [file(`for i in {1..1000}; do\n${`: ${"'a'".repeat(1200)}{1..200}\n`.repeat(10)}done\n`)], "bash scripts/f.sh", WORK],
  ["1 000 fichiers trouvés par un motif", [MANY_FILES, repeated(": /tmp/f*[0-9]")], "bash scripts/f.sh", WORK],
  ["nmap de 4 000 noms", [NUMBERS, repeated("nmap $L")], "bash scripts/f.sh > /dev/null 2>&1", WORK],
  ["ports de nmap", [NUMBERS, { type: "cmd", line: "IFS=' '; Q=$(printf '%s,' $L); export Q=${Q%,}" }, repeated('nmap -p "$Q" 10.10.0.10')], "bash scripts/f.sh > /dev/null 2>&1", COMMANDS],
  ["lecture dense, puis mots", [NUMBERS, ...afterReading(": $L")], "bash scripts/w.sh", WORK],
  ["lecture dense, puis accolades", afterReading(`: ${"{a,b}".repeat(8)}`), "bash scripts/w.sh", WORK],
  ["lecture dense, puis règles relues par sudo", [...asRoot(...fill("/etc/sudoers", "#\n", 1)), ...afterReading("echo >> /etc/passwd; sudo x")], "bash scripts/w.sh 2> /dev/null", WORK],
  ["lecture, motifs, calculs et accolades", EVERY_LIMIT, "bash scripts/w.sh > /dev/null", WORK],
  ["80 courtes suites d'accolades", [repeated(`echo ${"{1..2} ".repeat(80)}`)], "bash scripts/f.sh > /dev/null", COMMANDS],
  ["chiffres de printf %d", [ONES, quiet('printf %d "$X"')], "bash scripts/f.sh", WORK],
  ["0…9 de printf %d", [ONES, quiet('printf %d "0${X}9"')], "bash scripts/f.sh", WORK],
  ["chiffres de printf %f", [ONES, quiet('printf %f "$X"')], "bash scripts/f.sh", COMMANDS],
  ["hexadécimal de printf %f", [ONES, quiet('printf %f "0x$X"')], "bash scripts/f.sh", WORK],
  ["largeur de printf en argument", [ONES, quiet('printf "%*d" "$X"')], "bash scripts/f.sh", WORK],
  ["largeur de printf dans le modèle", [DIGITS, quiet('printf "%${N}d" 1')], "bash scripts/f.sh", WORK],
  ["précision de printf dans le modèle", [DIGITS, quiet('printf "%.${N}d" 1')], "bash scripts/f.sh", WORK],
  ["blancs autour d'un nombre", [SPACES, quiet('[ "$S" -eq 1 ]')], "bash scripts/f.sh", WORK],
  ["message fait de « bash: »", [doubled("'bash: '", 17), repeated('cat "$X"')], "bash scripts/f.sh 2> e > s", WORK],
  ["message fait de « bash: », sans espace", [doubled("bash:", 17), repeated('cat "$X"')], "bash scripts/f.sh 2> e > s", WORK],
  ["message fait de « s »", [doubled("s", 19), repeated('cat "$X"')], "bash scripts/f.sh 2> e > s", WORK],
  ["affectation de 4 000 deux-points", [quiet(`X=${":".repeat(4000)}`)], "bash scripts/f.sh", COMMANDS],
  ["affectation de 2 000 tildes", [quiet(`X=${"~:".repeat(2000)}`)], "bash scripts/f.sh", WORK],
  ["800 affectations avant une commande", [quiet(`${NAMES.slice(0, 800).map((name) => `${name}=`).join(" ")} :`)], "bash scripts/f.sh", WORK],
  ["env, 5 000 variables", [...variables(5), quiet("env")], "bash scripts/f.sh", WORK],
  ["$(X=1), 20 000 variables", [...variables(20), quiet(": $(X=1)")], "bash scripts/f.sh", WORK],
  ["bash -c, 20 000 variables", [...variables(20), quiet("bash -c :")], "bash scripts/f.sh", WORK],
  ["21 affectations dans un tube, 5 000 variables", [...variables(5), quiet(Array(21).fill("X=1").join(" | "))], "bash scripts/f.sh", WORK],
  ["900 fichiers cachés, 20 motifs", [HIDDEN_FILES, quiet(`: ${"/tmp/* ".repeat(20)}`)], "bash scripts/f.sh", WORK],
  ["umask, clauses", [doubled("+,", 18), quiet('umask "$X"')], "bash scripts/f.sh", WORK],
  ["umask, classes", [doubled("u=,", 17), quiet('umask "$X"')], "bash scripts/f.sh", WORK],
  ["motifs faits de crochets", [doubled("[", 11), quiet(`: ${"$X* ".repeat(8)}`)], "bash scripts/f.sh", WORK],
  ["motifs faits de classes", [doubled("[[:cntrl:]]", 8), quiet(`: ${"$X* ".repeat(8)}`)], "bash scripts/f.sh", WORK],
  ["motif au long chemin", [quiet(`: ${"./".repeat(2000)}*`)], "bash scripts/f.sh", WORK],
  ["mille variables exportées", [quiet("export a{1..1000}=1")], "bash scripts/f.sh", WORK],
  ["lettres de type", [doubled("a", 19), quiet('type "-$X"')], "bash scripts/f.sh", WORK],
  ["lettres de which", [doubled("a", 19), quiet('which "-$X"')], "bash scripts/f.sh", WORK],
  ["lettres de cat", [doubled("n", 19), quiet('cat "-$X"')], "bash scripts/f.sh", WORK],
  ["mille en-têtes de curl", [quiet("curl -H{1..1000}:1 10.10.0.10")], "bash scripts/f.sh", WORK],
  ["flag suivi de blancs", [SPACES, quiet('submit "x$S"')], "bash scripts/f.sh", WORK],
  ["un blanc avant un nombre de printf %d", [DIGITS, quiet('printf %d " 0x$N"')], "bash scripts/f.sh", WORK],
  ["un blanc avant un nombre de printf %f", [DIGITS, quiet('printf %f " .$N"')], "bash scripts/f.sh", WORK],
  ["mille nombres entre deux valeurs", [manyWords(HALFWAY, 1), quiet("printf %.0f $L")], "bash scripts/f.sh", WORK],
  ["chemin aux noms de 16 lettres", [doubled("aaaaaaaaaaaaaaaa/", 14), quiet('[ -f "$X" ]')], "bash scripts/f.sh", WORK],
  ["séquences après 16 lettres", [doubled("'aaaaaaaaaaaaaaaa\\n'", 15), quiet('echo -e "$X"')], "bash scripts/f.sh", WORK],
  ["500 en-têtes de même début, long de 1 000 lettres", [SAME, quiet("curl -H$P$P$P$P{1001..1500}:1 10.10.0.10")], "bash scripts/f.sh", WORK],
  ["mille en-têtes de même nom", [quiet("curl -HNom:{1..1000} 10.10.0.10")], "bash scripts/f.sh", WORK],
  ["mille variables de même début", [SAME, quiet("export $P{1001..2000}=1")], "bash scripts/f.sh", WORK],
  ["mille variables retirées de même début", [SAME, quiet("unset $P{1001..2000}")], "bash scripts/f.sh", WORK],
  ["mille champs de même début", [SAME, FIELDS, quiet('curl -d "$F" 10.10.0.10')], "bash scripts/f.sh", WORK],
  ["ensemble de 3 600 idéogrammes", [...IDEOGRAMS, quiet(": [$X]* [$X]*")], "bash scripts/f.sh", WORK],
  ["900 fichiers, ensemble de 3 600 idéogrammes", [...IDEOGRAMS, MANY_FILES, quiet(": /tmp/[$X]*")], "bash scripts/f.sh", WORK],
  ["ancre de 900 000 caractères", [DIGITS, quiet('curl "10.10.0.10/#$N"')], "bash scripts/f.sh", WORK],
  ["protocole de 900 000 caractères", [DIGITS, quiet('curl "a$N://x"')], "bash scripts/f.sh", WORK],
  ["champs aux « % » suivis d'un é", [doubled("%é", 17), quiet('curl "10.10.0.10/?$X"')], "bash scripts/f.sh", WORK],
  ["message cité par un script au long nom", [doubled("$'\\nbash: '", 17), LONG_NAME, repeated(CITED)], "bash scripts/f.sh", WORK],
  ["message court cité par un script au long nom", [doubled("$'\\nbash: '", 8), LONG_NAME, repeated(CITED)], "bash scripts/f.sh", COMMANDS],
  ["300 fois la même affectation", [quiet(`${"X=1 ".repeat(300)}:`)], "bash scripts/f.sh", READING],
  ["les quatre budgets", EVERY_BUDGET, "bash scripts/w.sh > /dev/null", WORK],
  ["mots denses, 1 000 tours", [file(`for i in {1..1000}; do\n${`: ${"a ".repeat(2000)}\n`.repeat(20)}done`)], "bash scripts/f.sh", READING],
]) {
  test(`un long script finit en moins de 3 secondes : ${title}`, () => {
    const session = GameSession.restore("initiation", "2026-12-08T13:32:00.000Z", actions);
    // Le temps du processeur ne dépend pas de ce que l'ordinateur fait d'autre.
    const start = process.cpuUsage();
    const { stderr } = session.execute(line);
    const { user, system } = process.cpuUsage(start);
    const elapsed = (user + system) / 1000;
    session.free();
    assert.ok(stderr.includes(expected), stderr.slice(-300));
    assert.ok(elapsed < 3000, `${Math.round(elapsed)} ms`);
  });
}

test("des substitutions imbriquées s'arrêtent, sous 64 niveaux de boucles aussi", () => {
  const substitutions = (depth) => "$(echo ".repeat(depth) + "fond" + ")".repeat(depth);
  assert.equal(play([], `echo ${substitutions(8)}`).stdout, "fond\n");
  assert.ok(play([], `echo ${substitutions(64)}`).stderr.includes(SUBSTITUTIONS));
  const heaviest = loops(31, `echo $(${loops(31, HEAVY)})`);
  assert.deepEqual([play([], heaviest).stderr, play([], heaviest).exitCode], ["", 0]);
  assert.ok(play([], loops(32, `echo $(${loops(32, "echo fond")})`)).stderr.includes(LEVELS));
});

const NESTING = "niveau d'imbrication des scripts (bash, ./script, source) limité à 8";
/** Le message de la limite, sans arrêt du moteur : la partie répond encore. */
for (const [title, script, line, expected] of [
  ["un script qui se relance", "bash scripts/f.sh", "bash scripts/f.sh", NESTING],
  ["un script qui se relance deux fois", "bash scripts/f.sh; bash scripts/f.sh", "bash scripts/f.sh", NESTING],
  ["un script qui se relance dans une substitution", "echo $(bash scripts/f.sh)", "bash scripts/f.sh", NESTING],
  ["un script qui se relance par un tube", "cat scripts/f.sh | bash", "bash scripts/f.sh", NESTING],
  ["bash -c qui se relance", "", `X='bash -c "$X"'; export X; bash -c "$X"`, NESTING],
  ["une variable qui double", "", "X=a; for i in {1..900}; do X=$X$X; done", "développement d'une commande limité à 1048576"],
]) {
  test(`rien ne tourne sans fin : ${title}`, () => {
    const session = GameSession.create("initiation", "2026-12-08T13:32:00.000Z");
    session.writeFile("f.sh", script);
    const start = process.cpuUsage();
    const { stderr } = session.execute(line);
    const { user, system } = process.cpuUsage(start);
    assert.ok(stderr.includes(expected), stderr.slice(-300));
    const elapsed = (user + system) / 1000;
    assert.ok(elapsed < 3000, `${Math.round(elapsed)} ms`);
    assert.equal(session.execute("echo a").stdout, "a\n");
    session.free();
  });
}
