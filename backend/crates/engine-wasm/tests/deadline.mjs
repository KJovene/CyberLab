// Une ligne tapée qui dure plus de 3 secondes est annulée. Le module lit l'heure avec `performance.now()` : ici, une
// fausse horloge avance quand le test le veut.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { loadEngine } from "./support/engine.mjs";

const STARTED_AT = "2026-12-08T13:32:00.000Z";
const NOTICE = "bash: (CyberLab) ligne annulée au bout de 3 secondes : rien de ce qu'elle a fait n'est gardé";
const { GameSession } = await loadEngine();
const realNow = performance.now;
afterEach(() => {
  performance.now = realNow;
});

/** L'horloge donne l'heure de départ `calls` fois, puis `elapsed` millisecondes de plus. */
function clockAfter(calls, elapsed) {
  let left = calls;
  performance.now = () => (left-- > 0 ? 1_000 : 1_000 + elapsed);
}

/** Tout ce que l'interface voit d'une partie. */
const picture = (session) => ({
  actions: session.actions(),
  transcript: session.transcript(),
  state: session.state(),
  prompt: session.prompt(),
  history: session.history(),
  isInputMasked: session.isInputMasked(),
});

const LINE = "cd /tmp; for i in {1..5}; do echo $i >> f; done; nmap 10.10.0.10; cat f; export X=1; su";

test("une ligne trop longue est annulée où qu'elle en soit, et la partie est celle d'avant", () => {
  const session = GameSession.create("initiation", STARTED_AT);
  session.execute("echo a > /tmp/f; X=0");
  const before = picture(session);
  let calls = 1;
  for (; calls < 1_000; calls++) {
    clockAfter(calls, 3_001);
    const output = session.execute(LINE);
    if (output.stderr !== NOTICE) break;
    assert.deepEqual(output, { stdout: "", stderr: NOTICE, exitCode: 1, clear: false });
    assert.deepEqual(picture(session), before);
  }
  assert.ok(calls > 20 && calls < 1_000, `${calls} vérifications`);
  // Finie, elle donne ce qu'elle aurait donné sans avoir jamais été annulée, et la partie gardée aussi.
  const untouched = GameSession.create("initiation", STARTED_AT);
  untouched.execute("echo a > /tmp/f; X=0");
  untouched.execute(LINE);
  const restored = GameSession.restore("initiation", STARTED_AT, session.actions());
  for (const other of [untouched, restored]) {
    assert.deepEqual(picture(other), picture(session));
    other.free();
  }
  session.free();
});

test("un mot de passe attendu l'est encore après une ligne annulée", () => {
  const session = GameSession.create("initiation", STARTED_AT);
  session.execute("sudo id");
  const before = picture(session);
  clockAfter(1, 3_001);
  assert.deepEqual(session.execute("recrue"), { stdout: "", stderr: NOTICE, exitCode: 1, clear: false, masked: true });
  assert.deepEqual(picture(session), before);
  performance.now = realNow;
  assert.match(session.execute("recrue").stdout, /uid=0\(root\)/);
  session.free();
});

test("3 secondes justes suffisent", () => {
  const session = GameSession.create("initiation", STARTED_AT);
  clockAfter(1, 3_000);
  assert.equal(session.execute("echo a").stdout, "a\n");
  session.free();
});

test("une partie gardée se rejoue sans limite de temps", () => {
  let now = 0;
  performance.now = () => (now += 10_000);
  const actions = Array.from({ length: 20 }, () => ({ type: "cmd", line: "echo a >> f" }));
  const session = GameSession.restore("initiation", STARTED_AT, actions);
  performance.now = realNow;
  assert.equal(session.execute("cat f").stdout, "a\n".repeat(20));
  session.free();
});
