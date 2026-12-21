// Ce que la façade garantit à l'interface : données transmises sans perte, erreurs lisibles, reprise après un arrêt.
import assert from "node:assert/strict";
import test from "node:test";
import { loadEngine, loadTestingEngine } from "./support/engine.mjs";

const STARTED_AT = "2026-12-08T13:32:00.000Z";
const { GameSession, ...livre } = await loadEngine();
const testing = await loadTestingEngine();

/** Erreur JavaScript ordinaire, avec ce message exact. */
const readableError = (message) => (error) => {
  assert.ok(error instanceof Error);
  assert.equal(error.name, "Error");
  assert.equal(error.message, message);
  return true;
};

test("une mission inconnue donne une erreur lisible", () => {
  const expected = readableError("Mission inconnue : absente");
  assert.throws(() => GameSession.create("absente", STARTED_AT), expected);
  assert.throws(() => GameSession.restore("absente", STARTED_AT, []), expected);
});

test("une date de début qui n'a pas la forme de toISOString() donne une erreur lisible", () => {
  for (const date of [
    "",
    "hier",
    "2026-12-08",
    "2026-12-08T13:32:00.000",
    "2026-12-08T13:32:00Z",
    "2026-12-08T13:32:00.000+01:00",
    " 2026-12-08T13:32:00.000Z",
    "2027-02-29T13:32:00.000Z",
    "2026-12-08T24:00:00.000Z",
    "Tue, 08 Dec 2026 13:32:00 GMT",
  ]) {
    const expected = readableError(`Date de début invalide : ${date}`);
    assert.throws(() => GameSession.create("initiation", date), expected);
    assert.throws(() => GameSession.restore("initiation", date, []), expected);
  }
});

test("un journal illisible donne une erreur lisible", () => {
  const cyclic = [];
  cyclic.push(cyclic);
  for (const actions of [undefined, null, "cmd", {}, [1n], cyclic]) {
    assert.throws(
      () => GameSession.restore("initiation", STARTED_AT, actions),
      readableError("Journal de partie illisible."),
    );
  }
});

test("une action inconnue traverse la façade sans changer", () => {
  const actions = JSON.parse(String.raw`[
    { "type": "entiers", "v": [0, 2147483648, 4294967296, 9007199254740991, -9007199254740991] },
    { "type": "decimaux", "v": [0.1, -2.5, 1e21, 1.5e-7, 1.2e20, 5e-324, 1.7976931348623157e308] },
    { "type": "cles", "": "vide", "__proto__": { "a": 1 }, "2": "deux", "dedans": { "__proto__": null, "": [] } },
    { "type": "textes", "🔑 é": "👩‍💻 e\u0301 \u0000\u2028\ufffd \"\\ud83d\\" },
    { "type": "cmd", "line": 42 },
    { "type": "script", "lang": "js", "file": "a.js", "calls": [{ "n": 9007199254740991 }], "stdout": "", "stderr": "", "exitCode": 0 },
    { "type": "file-write", "path": "a.sh", "content": "é" }
  ]`);
  const before = JSON.stringify(actions);
  const session = GameSession.restore("initiation", STARTED_AT, actions);
  const saved = session.actions();
  assert.deepEqual(saved, actions);
  assert.ok(Object.hasOwn(saved[2], "__proto__") && Object.hasOwn(saved[2].dedans, "__proto__"));
  assert.equal(Object.getPrototypeOf(saved[2]), Object.prototype);
  assert.equal(JSON.stringify(actions), before, "le journal reçu n'est pas modifié");
  session.free();
});

test("un texte coupé au milieu d'un emoji reste rejouable", () => {
  const session = GameSession.create("initiation", STARTED_AT);
  session.execute("submit \ud83d");
  assert.deepEqual(session.actions(), [{ type: "cmd", line: "submit \ufffd" }]);
  GameSession.restore("initiation", STARTED_AT, session.actions()).free();
  session.free();
});

test("le terminal affiché est restauré avec la partie", () => {
  const session = GameSession.create("initiation", STARTED_AT);
  const prompt = session.prompt();
  const output = session.execute("cat /etc/hosts");
  assert.deepEqual(session.transcript(), [{ prompt, line: "cat /etc/hosts", output }]);
  session.free();
});

test("le module livré n'a pas les fonctions de test", () => {
  assert.equal(GameSession.prototype.crash, undefined);
  assert.equal(GameSession.prototype.events, undefined);
  assert.equal(typeof livre.__wbg_reset_state, "function");
});

test("après un arrêt du moteur, une instance neuve reprend la partie", (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const { GameSession: Session, __wbg_reset_state: reset } = testing;
  const session = Session.create("initiation", STARTED_AT);
  session.execute("cat mission.txt");
  const journal = session.actions();

  assert.throws(() => session.crash(), WebAssembly.RuntimeError);
  assert.match(String(logged.mock.calls[0].arguments[0]), /arrêt provoqué par un test/);
  assert.throws(() => session.execute("cat mission.txt"), Error, "la partie arrêtée ne répond plus");

  reset();
  assert.throws(() => session.prompt(), Error, "une partie de l'ancienne instance est refusée");
  assert.throws(() => session.free(), Error, "elle ne se libère pas non plus");
  const restored = Session.restore("initiation", STARTED_AT, journal);
  assert.deepEqual(restored.actions(), journal);
  assert.equal(restored.state().done, 1);
  assert.equal(restored.execute("cat /etc/hosts").exitCode, 0);
  restored.free();
});
