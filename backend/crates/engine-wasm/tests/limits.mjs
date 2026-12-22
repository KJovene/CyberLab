// Les imbrications qu'un joueur choisit s'arrêtent à leur limite, avant la fin de la pile du module.
import assert from "node:assert/strict";
import test from "node:test";
import { loadEngine } from "./support/engine.mjs";

const { GameSession } = await loadEngine();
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
/** Le joueur devient root sans mot de passe ; `more` ajoute à ce que fait root avant. */
const administered = (...more) => [
  { type: "cmd", line: "sudo -s" },
  { type: "cmd", line: "recrue" },
  ...more,
  { type: "cmd", line: "echo 'recrue ALL=(ALL:ALL) NOPASSWD: ALL' >> /etc/sudoers" },
  { type: "cmd", line: "exit" },
];
/** Ajoute `count` fois 80 Ko de `text` au fichier `path`, en tant que root. */
const fill = (path, text, count) => [
  { type: "file-write", path: "s.sh", content: text.repeat(Math.floor(80_000 / text.length)) },
  { type: "cmd", line: `for i in {1..${count}}; do cat scripts/s.sh; done >> ${path}` },
];
/** Ajoute `length` caractères de `text` au fichier `path`, en tant que root. */
const small = (path, text, length) => [
  { type: "file-write", path: "s.sh", content: text.repeat(Math.floor(length / text.length)) },
  { type: "cmd", line: `cat scripts/s.sh >> ${path}` },
];
const RULE = "recrue ALL=(root) /usr/bin/id, /usr/bin/w*i\n";
const USER = "invite:x:1001:1001::/home/invite:/bin/bash\n";
const ACCOUNTS = Array.from({ length: 2000 }, (_, i) => `u${i}:x:${3000 + i}:1001::/home/u:/bin/sh\n`).join("");
/** Chaque écriture de `/etc/passwd` oblige `sudo` à en relire les 8 Ko. */
const MORE_USERS = { type: "cmd", line: "cat /etc/passwd > u" };
const REWRITING = repeated("cat u > /etc/passwd; sudo id > /dev/null 2>&1");
const NUMBERS = { type: "cmd", line: 'L=$(echo {1..1000}); export L="$L $L $L $L"' };
/** `L` contient 4 000 fois ce mot. */
const manyWords = (word) => ({ type: "cmd", line: `L=$(printf '${word} %.0s' {1..1000}); export L="$L $L $L $L"` });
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

for (const [title, actions, line, expected] of [
  ["sudo", [...administered(), quiet("sudo id")], "bash scripts/f.sh", COMMANDS],
  ["sudo refusé, sans mot de passe", [quiet("sudo id")], "bash scripts/f.sh", COMMANDS],
  ["62 sudo imbriqués", [...administered(), quiet(`${"sudo ".repeat(61)}x`)], "bash scripts/f.sh", WORK],
  ["sudo, règles de 240 Ko", [...administered(...fill("/etc/sudoers", RULE, 3)), quiet("sudo x")], "bash scripts/f.sh", WORK],
  ["sudo, règles de 80 Ko", [...administered(...fill("/etc/sudoers", RULE, 1)), quiet("sudo x")], "bash scripts/f.sh", WORK],
  ["sudo, 240 Ko de comptes", [...administered(...fill("/etc/passwd", USER, 3)), quiet("sudo id")], "bash scripts/f.sh", COMMANDS],
  ["ps -u, 2 000 comptes", [...administered(...small("/etc/passwd", ACCOUNTS, ACCOUNTS.length)), quiet("ps -u root")], "bash scripts/f.sh", WORK],
  ["sudo, comptes réécrits à chaque fois", [...administered(...small("/etc/passwd", ACCOUNTS.slice(0, 8000), 8000), { type: "cmd", line: "chmod 666 /etc/passwd" }), MORE_USERS, REWRITING], "bash scripts/f.sh", COMMANDS],
  ["sudo, règles de 8 Ko de commentaires", [...administered(...small("/etc/sudoers", "#\n", 8000)), quiet("sudo x")], "bash scripts/f.sh", WORK],
  ["sudo, règles de 8 Ko de lignes vides", [...administered(...small("/etc/sudoers", "\n", 8000)), quiet("sudo x")], "bash scripts/f.sh", WORK],
  ["sudo, règles de 8 Ko", [...administered(...small("/etc/sudoers", RULE, 8000)), quiet("sudo x")], "bash scripts/f.sh", WORK],
  ["sudo, règles de 2 Ko", [...administered(...small("/etc/sudoers", RULE, 2000)), quiet("sudo x")], "bash scripts/f.sh", COMMANDS],
  ["su refusé", [quiet("su")], "bash scripts/f.sh", COMMANDS],
  ["ps aux", [quiet("ps aux")], "bash scripts/f.sh", COMMANDS],
  ["ps, tubes de 100 commandes", [quiet(Array(100).fill("ps ax").join(" | "))], "bash scripts/f.sh", COMMANDS],
  ["ps -C, 4 000 noms", [NUMBERS, quiet('ps -C "$L"')], "bash scripts/f.sh", WORK],
  ["kill, 64 cibles", [quiet(`kill${" 99999".repeat(64)}`)], "bash scripts/f.sh", COMMANDS],
  ["kill $$, 64 fois", [quiet(`kill${" $$".repeat(64)}`)], "bash scripts/f.sh", COMMANDS],
  ["kill -9 $$", [quiet("kill -9 $$")], "bash scripts/f.sh", COMMANDS],
  ["kill -l, 4 000 noms", [manyWords("RTMAX-1"), quiet("kill -l $L")], "bash scripts/f.sh", WORK],
  ["ps, 524 288 lettres", [LETTERS, quiet('ps "$W"')], "bash scripts/f.sh", WORK],
  ["ps -p 1, 524 288 lettres", [LETTERS, quiet('ps -p 1 "-$W"')], "bash scripts/f.sh", WORK],
  ["su, option de 900 000 caractères", [DIGITS, quiet('su "-$N"')], "bash scripts/f.sh", WORK],
  ["su, nom de 900 000 caractères", [DIGITS, quiet('su "$N" x')], "bash scripts/f.sh", WORK],
  ["sudo, 100 règles écartées d'un long chemin", [...administered(...LONG_PATH), quiet("sudo id")], "bash scripts/f.sh", WORK],
  ["sudo -l, longue liste d'utilisateurs", [...administered(...LONG_RUN_AS), quiet("sudo -l")], "bash scripts/f.sh", WORK],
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
  ["refus de … | bash répétés", [LONG, EXPORT, repeated('echo "$M" | bash')], "bash scripts/f.sh 2> /dev/null", READING],
  ["mots denses, 1 000 tours", [file(`for i in {1..1000}; do\n${`: ${"a ".repeat(2000)}\n`.repeat(20)}done`)], "bash scripts/f.sh", READING],
]) {
  test(`un long script finit en moins de 3 secondes : ${title}`, () => {
    const session = GameSession.restore("initiation", "2026-12-08T13:32:00.000Z", actions);
    const start = performance.now();
    const { stderr } = session.execute(line);
    const elapsed = performance.now() - start;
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
