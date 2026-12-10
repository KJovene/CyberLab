import { describe, expect, it } from "vitest";
import { OutputBatcher, RunOutput } from "./output-batcher";

function setup() {
  let now = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const sent: [string, string][] = [];
  const batcher = new OutputBatcher((stream, text) => sent.push([stream, text]), {
    intervalMs: 50,
    now: () => now,
    setTimer: (fn, ms) => {
      const t = { at: now + ms, fn };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => {
      const i = timers.indexOf(t as (typeof timers)[number]);
      if (i >= 0) timers.splice(i, 1);
    },
  });
  const advance = (ms: number) => {
    now += ms;
    for (const t of [...timers]) {
      if (t.at <= now) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
    }
  };
  return { batcher, sent, advance, timers };
}

describe("OutputBatcher", () => {
  it("envoie tout de suite la première écriture, puis regroupe pendant l'intervalle", () => {
    const { batcher, sent, advance } = setup();
    batcher.write("stdout", "1");
    expect(sent).toEqual([["stdout", "1"]]);
    for (let i = 0; i < 1000; i++) batcher.write("stdout", "x");
    expect(sent).toHaveLength(1);
    advance(50);
    expect(sent).toEqual([
      ["stdout", "1"],
      ["stdout", "x".repeat(1000)],
    ]);
  });

  it("limite à deux messages (un par flux) par intervalle, même en alternant les flux", () => {
    const { batcher, sent, advance } = setup();
    batcher.write("stdout", "a");
    for (let i = 0; i < 100; i++) {
      batcher.write("stdout", "o");
      batcher.write("stderr", "e");
    }
    advance(50);
    expect(sent).toEqual([
      ["stdout", "a"],
      ["stdout", "o".repeat(100)],
      ["stderr", "e".repeat(100)],
    ]);
  });

  it("vide le tampon à l'écriture suivante quand le minuteur ne peut pas tourner (worker occupé)", () => {
    const { batcher, sent, timers, advance } = setup();
    batcher.write("stdout", "a");
    batcher.write("stdout", "b");
    timers.length = 0; // Python occupe le worker : aucun minuteur ne s'exécute
    advance(60);
    batcher.write("stdout", "c");
    expect(sent).toEqual([
      ["stdout", "a"],
      ["stdout", "bc"],
    ]);
  });

  it("flush() envoie le reste immédiatement", () => {
    const { batcher, sent } = setup();
    batcher.write("stdout", "a");
    batcher.write("stderr", "Traceback");
    batcher.flush();
    expect(sent).toEqual([
      ["stdout", "a"],
      ["stderr", "Traceback"],
    ]);
    batcher.flush();
    expect(sent).toHaveLength(2);
  });
});

describe("RunOutput", () => {
  it("chaque texte part avec le numéro de l'exécution pendant laquelle il a été écrit", () => {
    let now = 0;
    const sent: { type: string; runId: number; text: string }[] = [];
    const out = new RunOutput((msg) => sent.push(msg), {
      intervalMs: 50,
      now: () => now,
      setTimer: () => 0,
      clearTimer: () => {},
    });
    out.begin(1);
    out.write("stdout", "a");
    out.write("stdout", "b"); // regroupé, pas encore envoyé
    out.write("stderr", "tardif"); // par ex. rappel d'un minuteur, avant l'exécution suivante
    now = 10;
    out.begin(2);
    out.write("stdout", "c");
    now = 100;
    out.flush();
    expect(sent).toEqual([
      { type: "stdout", runId: 1, text: "a" },
      { type: "stdout", runId: 1, text: "b" },
      { type: "stderr", runId: 1, text: "tardif" },
      { type: "stdout", runId: 2, text: "c" },
    ]);
    expect(out.runId).toBe(2);
  });
});
