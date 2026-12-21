// Le module WebAssembly rejoue le corpus et doit donner les mêmes résultats que le moteur TypeScript, comme le fait
// `crates/missions/tests/corpus.rs` en natif. Comparaison par valeur JSON : voir `backend/corpus/README.md`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { loadEngine, loadTestingEngine } from "./support/engine.mjs";

const CORPUS = new URL("../../../corpus/etape-1/", import.meta.url);
/** Le corpus n'est jamais vide par erreur. */
const FEWEST_SCENARIOS = 60;

const scenarios = readdirSync(CORPUS)
  .filter((file) => file.endsWith(".json"))
  .map((file) => JSON.parse(readFileSync(new URL(file, CORPUS), "utf8")));

/** Partie rejouée action par action. */
class Player {
  constructor(GameSession, { mission, startedAt }) {
    this.restore = (actions) => GameSession.restore(mission, startedAt, actions);
    this.session = GameSession.create(mission, startedAt);
  }

  /** Joue une action et renvoie ce que l'enregistrement en garde. */
  play(action) {
    const eventsBefore = this.events()?.length;
    const output = this.perform(action);
    return { output, prompt: this.session.prompt(), events: this.events()?.slice(eventsBefore) };
  }

  perform(action) {
    if (action.type === "cmd" && typeof action.line === "string") return this.session.execute(action.line);
    if (action.type === "hint") return this.session.requestHint();
    // Seule une sauvegarde relue peut contenir une autre action.
    this.resume([...this.session.actions(), action]);
    return null;
  }

  resume(actions) {
    this.session.free();
    this.session = this.restore(actions);
  }

  /** `undefined` avec le module livré, qui ne montre pas les événements. */
  events() {
    return this.session.events?.();
  }

  /** État final au format du corpus. */
  end() {
    const { done, total, phase, hintsUsed, paths, objectives, xp } = this.session.state();
    return {
      done,
      total,
      captured: phase !== "attack",
      hintsUsed,
      paths,
      objectives: objectives.map(({ id, done, current }) => ({ id, done, current })),
      xp,
      actions: this.session.actions(),
    };
  }

  everything() {
    return [this.end(), this.session.prompt(), this.session.transcript(), this.events()];
  }
}

/** Ce que le terminal montre : chaque ligne tapée qui n'est pas blanche, après l'invite de l'étape précédente. */
function expectedTranscript(steps, firstPrompt) {
  return steps
    .map(({ action, output }, i) => ({ prompt: steps[i - 1]?.prompt ?? firstPrompt, line: action.line, output, action }))
    .filter(({ action, line }) => action.type === "cmd" && typeof line === "string" && line.trim() !== "")
    .map(({ prompt, line, output }) => ({ prompt, line, output }));
}

function replay(GameSession, scenario, showsEvents) {
  const player = new Player(GameSession, scenario);
  const transcript = expectedTranscript(scenario.steps, player.session.prompt());
  scenario.steps.forEach(({ action, output, prompt, events }, i) => {
    const expected = { output, prompt, events: showsEvents ? events : undefined };
    assert.deepEqual(player.play(action), expected, `étape ${i + 1} : ${JSON.stringify(action)}`);
  });
  assert.deepEqual(player.end(), scenario.final, "état final");
  assert.deepEqual(player.session.transcript(), transcript, "lignes affichées");

  const live = player.everything();
  player.resume(scenario.final.actions);
  assert.deepEqual(player.everything(), live, "journal rejoué");
  player.session.free();
}

test("le corpus est complet", () => assert.ok(scenarios.length >= FEWEST_SCENARIOS));

test("le module livré reproduit le corpus (sorties, invites, état final)", async (t) => {
  const { GameSession } = await loadEngine();
  for (const scenario of scenarios) await t.test(scenario.name, () => replay(GameSession, scenario, false));
});

test("le module de test reproduit aussi les événements", async (t) => {
  const { GameSession } = await loadTestingEngine();
  for (const scenario of scenarios) await t.test(scenario.name, () => replay(GameSession, scenario, true));
});
