// Le module WebAssembly rejoue le corpus et doit donner les mêmes résultats que le moteur TypeScript, comme le fait
// `crates/missions/tests/corpus.rs` en natif. Comparaison par valeur JSON : voir `backend/corpus/README.md`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { loadEngine, loadTestingEngine } from "./support/engine.mjs";
import { fnv1a32, inShortFormOf } from "./support/shortForm.mjs";

const CORPUS = new URL("../../../corpus/", import.meta.url);

const scenariosOf = (folder) =>
  readdirSync(new URL(folder, CORPUS))
    .filter((file) => file.endsWith(".json"))
    .map((file) => JSON.parse(readFileSync(new URL(folder + file, CORPUS), "utf8")));
const stage1 = scenariosOf("etape-1/");
/** Parties de la mission « essai », que seul le module de test connaît. */
const stage2 = scenariosOf("etape-2/");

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
    if (action.type === "interrupt") return this.session.interrupt();
    if (action.type === "file-write" && typeof action.path === "string" && typeof action.content === "string") {
      return this.session.writeFile(action.path, action.content);
    }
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

  /** État final au format du corpus ; `hasDisks` : avec l'empreinte des disques. */
  end(hasDisks) {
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
      ...(hasDisks && { disks: this.session.disks() }),
    };
  }

  everything(hasDisks) {
    const { session } = this;
    return [this.end(hasDisks), session.prompt(), session.isInputMasked(), session.history(), this.events()];
  }
}

/**
 * « Ce que montre le terminal » du README : lignes tapées et `^C`, avec l'invite de l'étape précédente. `reloadedAt` :
 * nombre de lignes montrées au dernier rechargement.
 */
function expectedTranscript(steps, firstPrompt) {
  let shown = [];
  let reloadedAt = 0;
  steps.forEach(({ action, output }, i) => {
    const prompt = steps[i - 1]?.prompt ?? firstPrompt;
    const isMasked = prompt === "Password: " || prompt.startsWith("[sudo] password for ");
    if (action.type === "interrupt" && output.exitCode === 130) shown.push({ prompt, line: "^C", output });
    else if (!isLine(action)) reloadedAt = PLAYED.has(action.type) ? reloadedAt : shown.length;
    else if (isMasked || action.line.trim() !== "") {
      if (output.clear) [shown, reloadedAt] = [[], 0];
      if (!output.clear || output.chunks?.length) shown.push({ prompt, line: isMasked ? "" : action.line, output });
    }
  });
  return { shown, reloadedAt };
}

const isLine = ({ type, line }) => type === "cmd" && typeof line === "string";
/** Actions qui ne font pas recharger la partie. */
const PLAYED = new Set(["hint", "interrupt", "file-write"]);

/**
 * Faux si une ligne a quitté le journal ou y est écrite autrement qu'elle a été tapée : rappel par « ! », journal plein.
 * Une partie rechargée ne montre alors plus le même écran.
 */
function journalHasEveryLine({ steps, final }) {
  const lines = (actions) => actions.filter(isLine).map(({ line }) => line).filter((line) => line.trim() !== "");
  return JSON.stringify(lines(steps.map(({ action }) => action))) === JSON.stringify(lines(final.actions));
}

function replay(GameSession, scenario, showsEvents) {
  const player = new Player(GameSession, scenario);
  const hasDisks = "disks" in scenario.final;
  const { shown: transcript, reloadedAt } = expectedTranscript(scenario.steps, player.session.prompt());
  const showsJournal = journalHasEveryLine(scenario);
  scenario.steps.forEach(({ action, output, prompt, events }, i) => {
    const expected = { output, prompt, events: showsEvents ? events : undefined };
    const actual = inShortFormOf(expected, player.play(action));
    assert.deepEqual(actual, expected, `étape ${i + 1} : ${JSON.stringify(action)}`);
  });
  assert.deepEqual(player.end(hasDisks), scenario.final, "état final");
  const shown = player.session.transcript();
  const compared = showsJournal ? transcript : transcript.slice(reloadedAt);
  const tail = compared.length === transcript.length ? shown : shown.slice(shown.length - compared.length);
  assert.deepEqual(inShortFormOf(compared, tail), compared, "lignes affichées");

  const live = player.everything(hasDisks);
  player.resume(scenario.final.actions);
  assert.deepEqual(player.everything(hasDisks), live, "journal rejoué");
  if (showsJournal) assert.deepEqual(player.session.transcript(), shown, "lignes affichées au rejeu");
  player.session.free();
}

test("le corpus est complet", () => {
  assert.ok(stage1.length >= 60);
  assert.ok(stage2.length >= 290);
});

test("l'empreinte est celle du README du corpus", () => {
  assert.equal(fnv1a32("foobar"), "bf9cf968");
  assert.equal(fnv1a32('{"at":1,"text":"é\\u0001🔑"}\n{"at":2,"text":"a\\n\\"/"}\n'), "07e3f304");
});

test("le module livré reproduit le corpus (sorties, invites, état final)", async (t) => {
  const { GameSession } = await loadEngine();
  for (const scenario of stage1) await t.test(scenario.name, () => replay(GameSession, scenario, false));
});

test("le module de test reproduit aussi les événements et les disques", async (t) => {
  const { GameSession } = await loadTestingEngine();
  for (const scenario of [...stage1, ...stage2]) await t.test(scenario.name, () => replay(GameSession, scenario, true));
});
