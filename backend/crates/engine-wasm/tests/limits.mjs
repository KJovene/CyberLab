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

for (const [title, actions, line, expected] of [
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
