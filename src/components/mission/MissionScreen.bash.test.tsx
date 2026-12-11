import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunAction } from "@/engine/game/runActions";
import { MissionScreen } from "./MissionScreen";

/**
 * Scripts bash de l'onglet Code : copiés dans ~/scripts de la machine (action `file-write`), jamais au
 * chargement, et lancés dans le terminal.
 */
const LIBRARY: Record<string, string> = {
  "exemples/bonjour.py": 'print("Bonjour")\n',
  "outils/autre.sh": "echo autre\n",
  "verif.sh": '#!/bin/bash\nfor h in 10.10.0.10; do echo "$h ok"; done\n',
};
const language = (path: string) => (path.endsWith(".py") ? "python" : path.endsWith(".sh") ? "bash" : "js");

const runPuts: RunAction[][] = [];

const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = String(input);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (url === "/api/files") return json({ files: Object.keys(LIBRARY).map((path) => ({ path, language: language(path) })) });
  if (url.startsWith("/api/files/") && (init.method ?? "GET") === "GET") {
    const path = decodeURIComponent(url.slice("/api/files/".length));
    return json({ path, language: language(path), content: LIBRARY[path], updatedAt: "2026-12-10T10:00:00.000Z" });
  }
  if (url.includes("/run") && init.method === "PUT") {
    runPuts.push((JSON.parse(init.body as string) as { actions: RunAction[] }).actions);
    return json({});
  }
  return json({});
});

const writes = () => (runPuts.at(-1) ?? []).filter((a) => a.type === "file-write");
const log = () => screen.getByRole("log");

beforeEach(() => {
  fetchMock.mockClear();
  runPuts.length = 0;
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openVerif(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("tab", { name: "Code" }));
  await user.click(await screen.findByRole("button", { name: "verif.sh" }));
  const panel = screen.getByRole("region", { name: "Code" });
  await within(panel).findByText(/Pas encore dans ta machine/);
  return panel;
}

describe("MissionScreen — scripts bash de l'onglet Code", () => {
  it("rien n'est écrit dans la machine à l'ouverture ; « Copier dans la machine » copie ce script et les autres .sh", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    const panel = await openVerif(user);
    expect(runPuts).toEqual([]);
    await user.click(within(panel).getByRole("button", { name: "Copier dans la machine" }));
    expect(await within(panel).findByText(/Copié dans ta machine/)).toBeInTheDocument();
    await waitFor(() =>
      expect(writes()).toEqual([
        { type: "file-write", path: "verif.sh", content: LIBRARY["verif.sh"] },
        { type: "file-write", path: "outils/autre.sh", content: LIBRARY["outils/autre.sh"] },
      ]),
    );
    // Les fichiers sont dans la machine : ls ~/scripts montre aussi les scripts bash.
    await user.click(screen.getByRole("tab", { name: "Terminal" }));
    await user.type(screen.getByLabelText("Commande"), "cat scripts/outils/autre.sh{Enter}");
    await waitFor(() => expect(log()).toHaveTextContent("echo autre"));
    await user.type(screen.getByLabelText("Commande"), "ls ~/scripts{Enter}");
    await waitFor(() => expect(log()).toHaveTextContent(/exemples\s*outils\s*verif\.sh/));
  });

  it("« Exécuter » copie le script puis le lance dans le terminal (bash ~/scripts/…, journalisé)", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    const panel = await openVerif(user);
    await user.click(within(panel).getByRole("button", { name: "Exécuter" }));
    await waitFor(() => expect(log()).toHaveTextContent("bash ~/scripts/verif.sh"));
    expect(log()).toHaveTextContent("10.10.0.10 ok");
    await waitFor(() => expect(runPuts.at(-1)).toContainEqual({ type: "cmd", line: "bash ~/scripts/verif.sh" }));
    expect(runPuts.at(-1)![0]).toEqual({ type: "file-write", path: "verif.sh", content: LIBRARY["verif.sh"] });
    // Sans droit d'exécution, ./scripts/verif.sh est refusé comme par bash.
    await user.type(screen.getByLabelText("Commande"), "./scripts/verif.sh{Enter}");
    await waitFor(() => expect(log()).toHaveTextContent("bash: ./scripts/verif.sh: Permission denied"));
  });

  it("partie rechargée : le script copié est rejoué dans la machine, l'onglet Code l'indique", async () => {
    const user = userEvent.setup();
    const initialActions: RunAction[] = [
      { type: "file-write", path: "verif.sh", content: LIBRARY["verif.sh"] },
      { type: "cmd", line: "chmod +x scripts/verif.sh" },
      { type: "cmd", line: "./scripts/verif.sh" },
    ];
    render(<MissionScreen missionId="initiation" initialActions={initialActions} startedAt="2026-12-10T10:00:00.000Z" />);
    await waitFor(() => expect(log()).toHaveTextContent("10.10.0.10 ok"));
    await user.click(screen.getByRole("tab", { name: "Code" }));
    await user.click(await screen.findByRole("button", { name: "verif.sh" }));
    expect(await within(screen.getByRole("region", { name: "Code" })).findByText(/Copié dans ta machine/)).toBeInTheDocument();
  });
});
