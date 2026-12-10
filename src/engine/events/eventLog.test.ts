import { describe, expect, it } from "vitest";
import { EventLog, MAX_COMMAND_RUN_EVENTS, MAX_EVENTS } from "./eventLog";

describe("EventLog", () => {
  it("conserve les événements dans l'ordre", () => {
    const log = new EventLog();
    log.emit({ type: "command_run", name: "ls" });
    log.emit({ type: "host_discovered", host: "10.10.0.5" });
    expect(log.all()).toEqual([
      { type: "command_run", name: "ls" },
      { type: "host_discovered", host: "10.10.0.5" },
    ]);
  });

  it("some teste un prédicat", () => {
    const log = new EventLog();
    log.emit({ type: "flag_submitted", correct: false });
    expect(log.some((e) => e.type === "flag_submitted" && !e.correct)).toBe(true);
    expect(log.some((e) => e.type === "hint_used")).toBe(false);
  });

  it("subscribe reçoit les événements et se désabonne", () => {
    const log = new EventLog();
    const seen: string[] = [];
    const off = log.subscribe((e) => seen.push(e.type));
    log.emit({ type: "command_run", name: "a" });
    off();
    log.emit({ type: "command_run", name: "b" });
    expect(seen).toEqual(["command_run"]);
  });

  it("garde au plus MAX_COMMAND_RUN_EVENTS command_run ; les autres événements toujours", () => {
    const log = new EventLog();
    const seen: string[] = [];
    log.subscribe((e) => seen.push(e.type));
    for (let i = 0; i < MAX_COMMAND_RUN_EVENTS + 50; i++) log.emit({ type: "command_run", name: i % 2 === 0 ? "true" : "false" });
    log.emit({ type: "host_discovered", host: "10.10.0.5" });
    expect(log.all().filter((e) => e.type === "command_run")).toHaveLength(MAX_COMMAND_RUN_EVENTS);
    expect(log.all()[log.all().length - 1]).toEqual({ type: "host_discovered", host: "10.10.0.5" });
    expect(seen).toHaveLength(MAX_COMMAND_RUN_EVENTS + 1);
  });

  it("P7-R9 : un événement identique au précédent (command_run intercalés ignorés) n'est pas ajouté, sauf hint_used", () => {
    const log = new EventLog();
    const seen: string[] = [];
    log.subscribe((e) => seen.push(e.type));
    const mod = { type: "file_modified", host: "10.10.0.2", path: "/f" } as const;
    for (let i = 0; i < 1000; i++) {
      log.emit({ type: "command_run", name: "echo" });
      log.emit(mod);
    }
    log.emit({ type: "file_modified", host: "10.10.0.2", path: "/g" });
    log.emit(mod);
    log.emit({ type: "hint_used", objectiveId: "o", level: 3 });
    log.emit({ type: "hint_used", objectiveId: "o", level: 3 });
    // Les command_run identiques successifs sont aussi fusionnés (le deuxième suit le premier file_modified).
    expect(log.all()).toEqual([
      { type: "command_run", name: "echo" },
      mod,
      { type: "command_run", name: "echo" },
      { type: "file_modified", host: "10.10.0.2", path: "/g" },
      mod,
      { type: "hint_used", objectiveId: "o", level: 3 },
      { type: "hint_used", objectiveId: "o", level: 3 },
    ]);
    expect(seen).toHaveLength(7);
  });

  it("P7-R10 : full() dès MAX_EVENTS événements ordinaires ; flag_submitted et hint_used jamais ignorés ni fusionnés", () => {
    const log = new EventLog();
    for (let i = 0; i < MAX_EVENTS - 1; i++) log.emit({ type: "host_discovered", host: `h${i}` });
    expect(log.full()).toBe(false);
    log.emit({ type: "host_discovered", host: "dernier" });
    expect(log.full()).toBe(true);
    log.emit({ type: "host_discovered", host: "ignoré" });
    log.emit({ type: "flag_submitted", correct: false });
    log.emit({ type: "flag_submitted", correct: false });
    log.emit({ type: "hint_used", objectiveId: "o", level: 1 });
    expect(log.all()).toHaveLength(MAX_EVENTS + 3);
    expect(log.all().slice(-3)).toEqual([
      { type: "flag_submitted", correct: false },
      { type: "flag_submitted", correct: false },
      { type: "hint_used", objectiveId: "o", level: 1 },
    ]);
  });
});
