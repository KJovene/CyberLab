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

test("des substitutions imbriquées s'arrêtent, sous 64 niveaux de boucles aussi", () => {
  const substitutions = (depth) => "$(echo ".repeat(depth) + "fond" + ")".repeat(depth);
  assert.equal(play([], `echo ${substitutions(8)}`).stdout, "fond\n");
  assert.ok(play([], `echo ${substitutions(64)}`).stderr.includes(SUBSTITUTIONS));
  const heaviest = loops(31, `echo $(${loops(31, HEAVY)})`);
  assert.deepEqual([play([], heaviest).stderr, play([], heaviest).exitCode], ["", 0]);
  assert.ok(play([], loops(32, `echo $(${loops(32, "echo fond")})`)).stderr.includes(LEVELS));
});
