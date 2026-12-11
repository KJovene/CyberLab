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
  // Dix gros scripts : jamais copiés en bloc (le journal des fichiers de la partie n'est pas consommé).
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`gros/g${i}.sh`, `# ${i}\n${"echo x\n".repeat(12_000)}`])),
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
  await within(panel).findByText(/Copié dans ta machine/);
  return panel;
}

describe("MissionScreen — scripts bash de l'onglet Code", () => {
  it("rien n'est écrit à l'ouverture de l'onglet ; ouvrir un .sh absent de la machine le copie, lui seul", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    await user.click(screen.getByRole("tab", { name: "Code" }));
    await screen.findByRole("button", { name: "verif.sh" });
    expect(runPuts).toEqual([]);
    await user.click(screen.getByRole("button", { name: "verif.sh" }));
    const panel = screen.getByRole("region", { name: "Code" });
    expect(await within(panel).findByText(/Copié dans ta machine/)).toBeInTheDocument();
    await waitFor(() => expect(writes()).toEqual([{ type: "file-write", path: "verif.sh", content: LIBRARY["verif.sh"] }]));
    // Les autres .sh de la bibliothèque ne sont pas copiés en bloc.
    await user.click(screen.getByRole("tab", { name: "Terminal" }));
    await user.type(screen.getByLabelText("Commande"), "ls ~/scripts{Enter}");
    await waitFor(() => expect(log()).toHaveTextContent(/exemples\s*verif\.sh/));
    expect(log()).not.toHaveTextContent("autre.sh");
  });

  it("lancer au terminal un .sh de la bibliothèque absent de la machine le copie d'abord (bash, ./, source)", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    await user.type(screen.getByLabelText("Commande"), "bash scripts/outils/autre.sh{Enter}");
    await waitFor(() => expect(log()).toHaveTextContent("autre"));
    await waitFor(() => expect(runPuts.at(-1)).toEqual([
      { type: "file-write", path: "outils/autre.sh", content: LIBRARY["outils/autre.sh"] },
      { type: "cmd", line: "bash scripts/outils/autre.sh" },
    ]));
    // L'historique garde la ligne une seule fois.
    await user.keyboard("{ArrowUp}");
    expect(screen.getByLabelText("Commande")).toHaveValue("bash scripts/outils/autre.sh");
    await user.keyboard("{ArrowUp}");
    expect(screen.getByLabelText("Commande")).toHaveValue("bash scripts/outils/autre.sh");
  });

  it("copie modifiée dans le terminal puis rechargement : jamais réécrite sans le bouton « Remplacer la version de la machine »", async () => {
    const user = userEvent.setup();
    const initialActions: RunAction[] = [
      { type: "file-write", path: "verif.sh", content: LIBRARY["verif.sh"] },
      { type: "cmd", line: "echo 'echo extra' >> scripts/verif.sh" },
    ];
    render(<MissionScreen missionId="initiation" initialActions={initialActions} startedAt="2026-12-10T10:00:00.000Z" />);
    await user.click(screen.getByRole("tab", { name: "Code" }));
    // Un autre script, exécuté depuis l'onglet Code : seul lui est copié.
    await user.click(await screen.findByRole("button", { name: "outils/autre.sh" }));
    const panel = screen.getByRole("region", { name: "Code" });
    await within(panel).findByText(/Copié dans ta machine/);
    await user.click(within(panel).getByRole("button", { name: "Exécuter" }));
    await waitFor(() => expect(log()).toHaveTextContent("bash ~/scripts/outils/autre.sh"));
    await user.type(screen.getByLabelText("Commande"), "cat scripts/verif.sh{Enter}");
    await waitFor(() => expect(log()).toHaveTextContent("echo extra"));
    // Le fichier modifié dans le terminal : état « autre version », remplacé seulement sur demande.
    await user.click(screen.getByRole("tab", { name: "Code" }));
    await user.click(await screen.findByRole("button", { name: "verif.sh" }));
    expect(await within(panel).findByText(/Ta machine a une autre version/)).toBeInTheDocument();
    expect(writes().map((w) => (w as { path: string }).path)).toEqual(["verif.sh", "outils/autre.sh"]);
    await user.click(within(panel).getByRole("button", { name: "Exécuter" }));
    expect(await within(panel).findByRole("alert")).toHaveTextContent("Remplacer la version de la machine");
    await user.click(within(panel).getByRole("button", { name: "Remplacer la version de la machine" }));
    expect(await within(panel).findByText(/Copié dans ta machine/)).toBeInTheDocument();
    await waitFor(() => expect(writes().at(-1)).toEqual({ type: "file-write", path: "verif.sh", content: LIBRARY["verif.sh"] }));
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
