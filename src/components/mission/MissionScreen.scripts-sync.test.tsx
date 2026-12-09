import { Activity } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NetCall } from "@/engine/net/types";
import type { RunAction } from "@/engine/game/runActions";
import type { RunOptions } from "@/runtime/CodeRunner";
import { MissionScreen } from "./MissionScreen";

/** CodeRunner simulé (le vrai exige l'isolation cross-origin et des workers). */
const shared = vi.hoisted(() => ({
  runners: [] as {
    current: { opts: RunOptions; resolve: (r: { exitCode: number }) => void } | null;
    disposed: boolean;
  }[],
}));

vi.mock("@/runtime/CodeRunner", () => {
  class CodeRunner {
    onStatus: ((s: string) => void) | null = null;
    current: { opts: RunOptions; resolve: (r: { exitCode: number }) => void } | null = null;
    disposed = false;
    constructor() {
      shared.runners.push(this);
    }
    isSupported() {
      return true;
    }
    run(opts: RunOptions) {
      return new Promise<{ exitCode: number }>((resolve) => {
        this.current = { opts, resolve };
      });
    }
    stop() {
      this.finish(130);
    }
    dispose() {
      this.disposed = true;
      // Comme le vrai : la promesse de `run` se résout plus tard (microtâche).
      this.finish(130);
    }
    finish(exitCode: number) {
      const c = this.current;
      this.current = null;
      c?.resolve({ exitCode });
    }
  }
  return { CodeRunner, isCodeRunnerSupported: () => true };
});

const INITIAL: RunAction[] = [{ type: "cmd", line: "cat mission.txt" }];
const getRoot: NetCall = { kind: "http", host: "10.10.0.10", port: 80, method: "GET", path: "/", headers: { Host: "10.10.0.10" }, body: "" };

let failPuts = false;
const puts: { ok: boolean; actions: RunAction[] }[] = [];

const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = String(input);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (url === "/api/files") return json({ files: [{ path: "exemples/requete_http.js", language: "js" }] });
  if (url.startsWith("/api/files/")) return json({ path: "exemples/requete_http.js", language: "js", content: "// js" });
  if (init.method === "PUT") {
    const { actions } = JSON.parse(init.body as string) as { actions: RunAction[] };
    puts.push({ ok: !failPuts, actions });
    if (failPuts) throw new TypeError("réseau");
    return json({});
  }
  return json({});
});

const savedScripts = () => puts.filter((p) => p.ok && p.actions.some((a) => a.type === "script"));

beforeEach(() => {
  shared.runners.length = 0;
  puts.length = 0;
  failPuts = false;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function View({ mode }: { mode: "visible" | "hidden" }) {
  return (
    <Activity mode={mode}>
      <MissionScreen missionId="initiation" initialActions={INITIAL} />
    </Activity>
  );
}

/** Lance l'exemple depuis le terminal, fait une requête et écrit une ligne ; le script reste en cours. */
async function startScript() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Commande"), "node exemples/requete_http.js{Enter}");
  const runner = await waitFor(() => {
    const r = shared.runners.find((x) => x.current !== null);
    expect(r).toBeDefined();
    return r!;
  });
  act(() => {
    runner.current!.opts.network!(getRoot);
    runner.current!.opts.onStdout("Statut : 200\n");
  });
  return runner;
}

describe("MissionScreen — script interrompu par la sortie de l'écran", () => {
  it("démontage pendant un script : l'action script (code 130, appels faits) est sauvegardée", async () => {
    const view = render(<View mode="visible" />);
    await startScript();
    view.unmount();
    await waitFor(() => expect(savedScripts()).toHaveLength(1));
    expect(savedScripts()[0].actions).toEqual([
      ...INITIAL,
      {
        type: "script",
        lang: "js",
        file: "exemples/requete_http.js",
        calls: [getRoot],
        stdout: "Statut : 200\n",
        stderr: "",
        exitCode: 130,
      },
    ]);
  });

  it("masqué (Activity) pendant un script puis réaffiché : la sauvegarde échouée repart au retour", async () => {
    const view = render(<View mode="visible" />);
    const runner = await startScript();
    failPuts = true;
    view.rerender(<View mode="hidden" />);
    expect(runner.disposed).toBe(true);
    // L'envoi au masquage échoue (réseau) : rien n'est enregistré.
    await waitFor(() => expect(puts.some((p) => !p.ok && p.actions.some((a) => a.type === "script"))).toBe(true));
    expect(savedScripts()).toEqual([]);

    failPuts = false;
    view.rerender(<View mode="visible" />);
    await waitFor(() => expect(savedScripts()).toHaveLength(1));
    expect(savedScripts()[0].actions.at(-1)).toMatchObject({ type: "script", calls: [getRoot], exitCode: 130 });
    // Réaffiché sans changement depuis : aucun envoi de plus.
    const count = puts.length;
    view.rerender(<View mode="hidden" />);
    view.rerender(<View mode="visible" />);
    await act(async () => {});
    expect(puts).toHaveLength(count);
  });
});
