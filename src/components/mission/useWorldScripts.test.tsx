import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MissionRun } from "@/engine/game/missionRun";
import { getMission } from "@/missions";
import type { Library, OpenFile } from "@/components/atelier/useLibrary";
import { useWorldScripts } from "./useWorldScripts";

const AT = { startedAt: new Date("2026-12-08T13:32:00Z") };

/** Bibliothèque minimale : fichier affiché et état de l'enregistrement. */
function fakeLib(current: OpenFile | null, state: "idle" | "dirty" | "saved" = "idle"): Library {
  return { snapshot: () => current, save: { state } } as unknown as Library;
}

const writes = (run: MissionRun) => run.actions().filter((a) => a.type === "file-write");

describe("useWorldScripts : règle de copie (P7-R21)", () => {
  it("réponse d'enregistrement plus ancienne que l'éditeur : ignorée (pas d'écriture, pas de va-et-vient)", () => {
    const run = new MissionRun(getMission("initiation")!, AT);
    const lib = fakeLib({ path: "a.sh", language: "bash", content: "echo v2\n" });
    const { result } = renderHook(() => useWorldScripts(run, lib));
    act(() => result.current.saved("a.sh", "echo v1\n"));
    expect(writes(run)).toEqual([]);
    act(() => result.current.saved("a.sh", "echo v2\n"));
    expect(writes(run)).toEqual([{ type: "file-write", path: "a.sh", content: "echo v2\n" }]);
    // Un fichier qui n'est pas affiché (brouillon enregistré) : copié tel quel.
    act(() => result.current.saved("b.sh", "echo b\n"));
    expect(writes(run)).toHaveLength(2);
  });

  it("copie silencieuse seulement si la machine a la dernière version copiée ; sinon « autre version »", () => {
    const run = new MissionRun(getMission("initiation")!, AT);
    const { result } = renderHook(() => useWorldScripts(run, fakeLib(null)));
    expect(result.current.stateOf("a.sh", "v1")).toBe("absent");
    act(() => void result.current.copy("a.sh", "v1"));
    expect(result.current.stateOf("a.sh", "v1")).toBe("copied");
    expect(result.current.stateOf("a.sh", "v2")).toBe("stale");
    act(() => void result.current.copy("a.sh", "v2"));
    expect(run.scriptFile("a.sh")).toBe("v2");
    run.execute("echo terminal >> scripts/a.sh");
    expect(result.current.stateOf("a.sh", "v3")).toBe("diverged");
    let outcome: string | undefined;
    act(() => void (outcome = result.current.copy("a.sh", "v3")));
    expect(outcome).toBe("diverged");
    expect(run.scriptFile("a.sh")).toBe("v2terminal\n");
    act(() => void result.current.copy("a.sh", "v3", { replace: true }));
    expect(run.scriptFile("a.sh")).toBe("v3");
  });

  it("avant une ligne du terminal : seulement des modifications pas encore copiées, jamais une copie divergente", () => {
    const run = new MissionRun(getMission("initiation")!, AT);
    let lib = fakeLib({ path: "a.sh", language: "bash", content: "v1" }, "dirty");
    const { result, rerender } = renderHook(() => useWorldScripts(run, lib));
    act(() => result.current.beforeLine());
    expect(run.scriptFile("a.sh")).toBe("v1");
    run.execute("echo t >> scripts/a.sh");
    lib = fakeLib({ path: "a.sh", language: "bash", content: "v2" }, "dirty");
    rerender();
    act(() => result.current.beforeLine());
    expect(run.scriptFile("a.sh")).toBe("v1t\n");
  });
});
