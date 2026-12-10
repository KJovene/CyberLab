import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MissionRun } from "@/engine/game/missionRun";
import type { NetCall } from "@/engine/net/types";
import { getMission } from "@/missions";
import type { RunOptions } from "@/runtime/CodeRunner";
import { TerminalView } from "@/components/terminal/Terminal";
import { useTerminal } from "@/components/terminal/useTerminal";
import { useScriptRunner, type ScriptRunnerLike } from "./useScriptRunner";

/** Date de début des parties de test (horloge simulée). */
const AT = { startedAt: new Date("2026-12-08T13:32:00Z") };

afterEach(cleanup);

/** CodeRunner simulé : chaque `run` est piloté par le test (sortie, réseau, fin). */
class FakeRunner implements ScriptRunnerLike {
  onStatus: ((s: "idle" | "loading" | "running") => void) | null = null;
  supported = true;
  current: { opts: RunOptions; resolve: (r: { exitCode: number }) => void; reject: (e: unknown) => void } | null = null;
  stop = vi.fn(() => this.finish(130));
  dispose = vi.fn(() => this.finish(130));
  isSupported() {
    return this.supported;
  }
  run(opts: RunOptions) {
    return new Promise<{ exitCode: number }>((resolve, reject) => {
      this.current = { opts, resolve, reject };
      this.onStatus?.("running");
    });
  }
  finish(exitCode: number) {
    const c = this.current;
    this.current = null;
    this.onStatus?.("idle");
    c?.resolve({ exitCode });
  }
  crash(err: unknown) {
    const c = this.current;
    this.current = null;
    this.onStatus?.("idle");
    c?.reject(err);
  }
}

const getRoot: NetCall = { kind: "http", host: "10.10.0.10", port: 80, method: "GET", path: "/", headers: { Host: "10.10.0.10" }, body: "" };

function setup() {
  const run = new MissionRun(getMission("initiation")!, AT);
  const runner = new FakeRunner();
  const written: [string, string][] = [];
  const write = (kind: "stdout" | "stderr", text: string) => written.push([kind, text]);
  const hook = renderHook(() => useScriptRunner(run, { createRunner: () => runner }));
  const source = (code = "const r = await fetch('http://10.10.0.10/');", file = "exemples/requete_http.js") => ({
    lang: "js" as const,
    file,
    load: async () => ({ ok: true as const, code }),
  });
  return { run, runner, written, write, hook, source };
}

describe("useScriptRunner", () => {
  it("beginScript, appels réseau relayés à netCall, puis endScript avec la sortie", async () => {
    const { run, runner, written, write, hook, source } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = hook.result.current.execute(source(), write);
    });
    await waitFor(() => expect(runner.current).not.toBeNull());
    expect(hook.result.current.busy).toBe(true);
    expect(run.scriptRunning()).toBe(true);
    const { opts } = runner.current!;
    expect(opts).toMatchObject({ lang: "js", file: "exemples/requete_http.js", code: "const r = await fetch('http://10.10.0.10/');" });
    const netCall = vi.spyOn(run, "netCall");
    expect(opts.network!(getRoot)).toMatchObject({ ok: true, status: 200 });
    expect(netCall).toHaveBeenCalledWith(getRoot);
    act(() => {
      opts.onStdout("Statut : ");
      opts.onStdout("200\n");
      opts.onStderr("attention\n");
    });
    await act(async () => {
      runner.finish(0);
      await done;
    });
    expect(written).toEqual([
      ["stdout", "Statut : "],
      ["stdout", "200\n"],
      ["stderr", "attention\n"],
    ]);
    expect(run.actions()).toEqual([
      { type: "script", lang: "js", file: "exemples/requete_http.js", calls: [getRoot], stdout: "Statut : 200\n", stderr: "attention\n", exitCode: 0 },
    ]);
    expect(run.objectives().find((o) => o.id === "visiter")?.done).toBe(true);
    expect(run.scriptRunning()).toBe(false);
    expect(hook.result.current.busy).toBe(false);
  });

  it("Arrêter : stop du runner, endScript avec le code 130 et les appels déjà faits", async () => {
    const { run, runner, write, hook, source } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = hook.result.current.execute(source("while (true) {}"), write);
    });
    await waitFor(() => expect(runner.current).not.toBeNull());
    runner.current!.opts.network!(getRoot);
    await act(async () => {
      hook.result.current.stop();
      await done;
    });
    expect(runner.stop).toHaveBeenCalled();
    expect(run.actions()).toMatchObject([{ type: "script", calls: [getRoot], exitCode: 130 }]);
  });

  it("le runner échoue (worker impossible à créer) : endScript quand même, code 1, message", async () => {
    const { run, runner, written, write, hook, source } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = hook.result.current.execute(source(), write);
    });
    await waitFor(() => expect(runner.current).not.toBeNull());
    await act(async () => {
      runner.crash(new Error("Worker indisponible"));
      await done;
    });
    expect(run.actions()).toMatchObject([{ type: "script", exitCode: 1, stderr: expect.stringContaining("Worker indisponible") }]);
    expect(written.at(-1)?.[0]).toBe("stderr");
    expect(run.scriptRunning()).toBe(false);
  });

  it("démontage pendant l'exécution : le runner est détruit et l'action quand même journalisée", async () => {
    const { run, runner, write, hook, source } = setup();
    act(() => {
      void hook.result.current.execute(source(), write);
    });
    await waitFor(() => expect(runner.current).not.toBeNull());
    runner.current!.opts.onStdout("début\n");
    // Synchrone : les nettoyages suivants (sauvegarde automatique) voient déjà l'action.
    hook.unmount();
    expect(run.actions()).toMatchObject([{ type: "script", exitCode: 130, stdout: "début\n" }]);
    expect(run.scriptRunning()).toBe(false);
    expect(runner.dispose).toHaveBeenCalled();
    // La fin tardive du runner ne journalise rien de plus.
    await act(async () => {});
    expect(run.actions()).toHaveLength(1);
  });

  it("fichier introuvable : message, rien n'est exécuté ni journalisé", async () => {
    const { run, runner, written, write, hook } = setup();
    await act(() =>
      hook.result.current.execute(
        { lang: "python", file: "x.py", load: async () => ({ ok: false, stderr: "python: can't open file", exitCode: 2 }) },
        write,
      ),
    );
    expect(written).toEqual([["stderr", "python: can't open file\n"]]);
    expect(runner.current).toBeNull();
    expect(run.actions()).toEqual([]);
    expect(hook.result.current.busy).toBe(false);
  });

  it("sans isolation cross-origin : message, rien n'est journalisé", async () => {
    const { run, runner, written, write, hook, source } = setup();
    runner.supported = false;
    await act(() => hook.result.current.execute(source(), write));
    expect(written[0]).toEqual(["stderr", expect.stringContaining("isolation cross-origin")]);
    expect(run.actions()).toEqual([]);
  });

  it("input() : l'invite est exposée, la réponse est rendue au script", async () => {
    const { runner, write, hook, source } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = hook.result.current.execute({ ...source(), lang: "python", file: "a.py" }, write);
    });
    await waitFor(() => expect(runner.current).not.toBeNull());
    let answer: Promise<string> = Promise.resolve("");
    act(() => {
      answer = runner.current!.opts.onInputRequest("Nom ? ");
    });
    expect(hook.result.current.inputPrompt).toBe("Nom ? ");
    act(() => hook.result.current.answer("Kevin"));
    await expect(answer).resolves.toBe("Kevin");
    expect(hook.result.current.inputPrompt).toBeNull();
    await act(async () => {
      runner.finish(0);
      await done;
    });
  });

  it("la sortie conservée dans l'action est bornée (troncature du moteur), l'affichage reçoit tout", async () => {
    const { run, runner, written, write, hook, source } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = hook.result.current.execute(source(), write);
    });
    await waitFor(() => expect(runner.current).not.toBeNull());
    for (let i = 0; i < 300; i++) runner.current!.opts.onStdout("x".repeat(100) + "\n");
    await act(async () => {
      runner.finish(0);
      await done;
    });
    expect(written).toHaveLength(300);
    const action = run.actions()[0] as { stdout: string };
    expect(action.stdout.length).toBeLessThanOrEqual(20_000);
    expect(action.stdout).toContain("[sortie tronquée]");
  });
});

describe("terminal pendant un script", () => {
  function Screen({ run, runner }: { run: MissionRun; runner: FakeRunner }) {
    const scripts = useScriptRunner(run, { createRunner: () => runner });
    const t = useTerminal(run, {
      busy: scripts.busy,
      inputPrompt: scripts.inputPrompt,
      onInput: scripts.answer,
      onInterrupt: scripts.stop,
      intercept: (line) =>
        line === "node a.js"
          ? () => void scripts.execute({ lang: "js", file: "a.js", load: async () => ({ ok: true, code: "" }) }, t.write)
          : null,
    });
    return <TerminalView t={t} busyLabel="Script en cours" />;
  }

  it("la saisie est désactivée pendant l'exécution, Ctrl+C arrête le script et rend la main", async () => {
    const run = new MissionRun(getMission("initiation")!, AT);
    const runner = new FakeRunner();
    const user = userEvent.setup();
    render(<Screen run={run} runner={runner} />);
    const input = screen.getByLabelText("Commande");
    await user.type(input, "node a.js{Enter}");
    await waitFor(() => expect(input).toHaveAttribute("readonly"));
    await user.type(input, "whoami{Enter}");
    expect(input).toHaveValue("");
    expect(run.actions()).toEqual([]);
    await user.keyboard("{Control>}c{/Control}");
    await waitFor(() => expect(input).not.toHaveAttribute("readonly"));
    expect(runner.stop).toHaveBeenCalled();
    expect(run.actions()).toMatchObject([{ type: "script", file: "a.js", exitCode: 130 }]);
    await user.type(input, "whoami{Enter}");
    expect(run.actions()).toHaveLength(2);
    expect(screen.getByRole("log")).toHaveTextContent("^C");
  });
});
