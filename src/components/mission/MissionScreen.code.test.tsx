import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MissionScreen } from "./MissionScreen";

const LIBRARY: Record<string, string> = {
  "exemples/bonjour.py": 'print("Bonjour")\n',
  "exemples/bonjour.sh": '#!/bin/bash\necho "Bonjour"\n',
  "exemples/requete_http.js": "// js\n",
};
const language = (path: string) => (path.endsWith(".py") ? "python" : path.endsWith(".sh") ? "bash" : "js");

const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = String(input);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (url === "/api/files") {
    return json({ files: Object.keys(LIBRARY).map((path) => ({ path, language: language(path) })) });
  }
  if (url.startsWith("/api/files/") && (init.method ?? "GET") === "GET") {
    const path = decodeURIComponent(url.slice("/api/files/".length));
    if (!(path in LIBRARY)) return json({ error: "Fichier introuvable." }, 404);
    return json({ path, language: language(path), content: LIBRARY[path] });
  }
  return json({});
});

const requested = () => fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url)}`);

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MissionScreen — scripts", () => {
  it("quatre onglets mobiles : Mission, Terminal, Code, Objectifs ; bascule Terminal/Code sur ordinateur", () => {
    render(<MissionScreen missionId="initiation" />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Mission", "Terminal", "Code", "Objectifs"]);
    const group = screen.getByRole("group", { name: "Zone principale" });
    expect(group).toHaveClass("hidden", "lg:flex");
    expect(screen.getByRole("button", { name: "Terminal", pressed: true })).toBeInTheDocument();
  });

  it("la bibliothèque n'est chargée qu'à l'ouverture de l'onglet Code", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    expect(screen.queryByRole("region", { name: "Code" })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("tab", { name: "Code" }));
    expect(screen.getByRole("region", { name: "Code" })).toBeInTheDocument();
    await waitFor(() => expect(requested()[0]).toBe("GET /api/files"));
    expect(await screen.findByRole("button", { name: "exemples/requete_http.js" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Code", pressed: true })).toBeInTheDocument();
  });

  it("premier fichier ouvert : l'exemple Python, sauf dans une mission Linux (un script bash), sans rien copier", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<MissionScreen missionId="initiation" />);
    await user.click(screen.getByRole("tab", { name: "Code" }));
    expect(await screen.findByRole("textbox", { name: "Code de exemples/bonjour.py" })).toBeInTheDocument();
    unmount();
    fetchMock.mockClear();
    render(<MissionScreen missionId="linux-script" />);
    await user.click(screen.getByRole("tab", { name: "Code" }));
    expect(await screen.findByRole("textbox", { name: "Code de exemples/bonjour.sh" })).toBeInTheDocument();
    // Ouvert d'office, il n'est pas copié dans la machine (seul un fichier choisi par le joueur l'est).
    await new Promise((r) => setTimeout(r, 50));
    expect(requested().filter((r) => r.startsWith("PUT /api/missions/"))).toEqual([]);
  });

  it("ls ~/scripts liste la bibliothèque, sans rien journaliser", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    await user.type(screen.getByLabelText("Commande"), "ls ~/scripts{Enter}");
    await waitFor(() => expect(screen.getByRole("log")).toHaveTextContent("exemples"));
    await user.type(screen.getByLabelText("Commande"), "ls ~/scripts/exemples{Enter}");
    await waitFor(() => expect(screen.getByRole("log")).toHaveTextContent("requete_http.js"));
    expect(requested().filter((r) => r.startsWith("PUT"))).toEqual([]);
  });

  it("python inexistant.py : message réaliste, rien d'exécuté ni de journalisé", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    await user.type(screen.getByLabelText("Commande"), "python inexistant.py{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("log")).toHaveTextContent(
        "python: can't open file '/home/recrue/scripts/inexistant.py': [Errno 2] No such file or directory",
      ),
    );
    expect(screen.getByLabelText("Commande")).not.toHaveAttribute("readonly");
    expect(requested().filter((r) => r.startsWith("PUT"))).toEqual([]);
    // L'historique garde la ligne tapée.
    await user.keyboard("{ArrowUp}");
    expect(screen.getByLabelText("Commande")).toHaveValue("python inexistant.py");
  });
});
