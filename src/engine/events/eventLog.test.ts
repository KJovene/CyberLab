import { describe, expect, it } from "vitest";
import { EventLog, MAX_COMMAND_RUN_EVENTS } from "./eventLog";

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
    for (let i = 0; i < MAX_COMMAND_RUN_EVENTS + 50; i++) log.emit({ type: "command_run", name: "true" });
    log.emit({ type: "host_discovered", host: "10.10.0.5" });
    expect(log.all().filter((e) => e.type === "command_run")).toHaveLength(MAX_COMMAND_RUN_EVENTS);
    expect(log.all()[log.all().length - 1]).toEqual({ type: "host_discovered", host: "10.10.0.5" });
    expect(seen).toHaveLength(MAX_COMMAND_RUN_EVENTS + 1);
  });
});
