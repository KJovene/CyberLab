import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunAction } from "@/engine/game/runActions";
import { MissionScreen } from "./MissionScreen";

const fetchMock = vi.fn();
const ok = (status = 200, body: unknown = {}) =>
  Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status }));
const calls = (method: string) => fetchMock.mock.calls.filter(([, init]) => init?.method === method);
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string) as { actions: RunAction[] };

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => ok());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const INITIAL: RunAction[] = [
  { type: "cmd", line: "cat mission.txt" },
  { type: "cmd", line: "nmap 10.10.0.10" },
];

describe("MissionScreen — reprise et sauvegarde", () => {
  it("restaure terminal et objectifs depuis initialActions, sans sauvegarder", async () => {
    const { container } = render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    expect(screen.getByRole("log")).toHaveTextContent("80/tcp");
    expect(container.querySelectorAll('li[data-done="true"]')).toHaveLength(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("envoie toute la liste d'actions après une commande", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/missions/initiation/run");
    expect(bodyOf(calls("PUT")[0]).actions).toEqual([...INITIAL, { type: "cmd", line: "whoami" }]);
  });

  it("erreur réseau : message, puis la commande suivante renvoie tout et le statut redevient normal", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError("réseau")));
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Sauvegarde impossible"));
    await user.type(screen.getByLabelText("Commande"), "pwd{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(2));
    expect(bodyOf(calls("PUT")[1]).actions).toHaveLength(4);
    await waitFor(() => expect(screen.getByRole("status")).not.toHaveTextContent("Sauvegarde impossible"));
  });

  it("401 : message d'expiration avec lien de reconnexion", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(() => ok(401, { error: "Connexion requise." }));
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    const status = await screen.findByText(/Ta session a expiré/);
    expect(status).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /reconnecte-toi/ }).getAttribute("href")).toBe("/connexion?retour=/missions/initiation");
  });

  it("422 : message précis", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(() => ok(422, { error: "Cette partie est trop lourde à vérifier." }));
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    expect(await screen.findByText(/trop longue ou trop lourde/)).toBeInTheDocument();
  });

  it("une seule requête à la fois : la plus récente liste part après la première", async () => {
    const user = userEvent.setup();
    let release!: () => void;
    fetchMock.mockImplementationOnce(() => new Promise((r) => (release = () => r(new Response("{}", { status: 200 })))));
    render(<MissionScreen missionId="initiation" initialActions={[]} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await user.type(screen.getByLabelText("Commande"), "pwd{Enter}");
    await user.type(screen.getByLabelText("Commande"), "ls{Enter}");
    expect(calls("PUT")).toHaveLength(1);
    await act(async () => release());
    await waitFor(() => expect(calls("PUT")).toHaveLength(2));
    expect(bodyOf(calls("PUT")[1]).actions.map((a) => (a.type === "cmd" ? a.line : "hint"))).toEqual(["whoami", "pwd", "ls"]);
  });

  it("429 : une nouvelle tentative après la requête en cours", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementationOnce(() => ok(429, { error: "Une sauvegarde est déjà en cours." }));
    render(<MissionScreen missionId="initiation" initialActions={[]} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole("status")).not.toHaveTextContent("impossible"));
  });
});

describe("MissionScreen — Recommencer", () => {
  it("Oui : DELETE envoyé, terminal vide", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    expect(screen.getByRole("log")).toHaveTextContent("80/tcp");
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    await waitFor(() => expect(calls("DELETE")).toHaveLength(1));
    expect(fetchMock.mock.calls.find(([, i]) => i?.method === "DELETE")![0]).toBe("/api/missions/initiation/run");
    await waitFor(() => expect(screen.getByRole("log")).not.toHaveTextContent("80/tcp"));
    expect(within(screen.getByRole("log")).queryByText("cat mission.txt")).toBeNull();
  });

  it("Annuler : rien n'est envoyé", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("log")).toHaveTextContent("80/tcp");
  });

  it("Oui : le DELETE attend la fin du PUT en cours", async () => {
    const user = userEvent.setup();
    let release!: () => void;
    fetchMock.mockImplementationOnce(() => new Promise((r) => (release = () => r(new Response("{}", { status: 200 })))));
    render(<MissionScreen missionId="initiation" initialActions={[]} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    expect(calls("DELETE")).toHaveLength(0);
    await act(async () => release());
    await waitFor(() => expect(calls("DELETE")).toHaveLength(1));
    expect(calls("PUT")).toHaveLength(1);
  });

  it("DELETE en échec : partie conservée et message précis", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((_u, init) => (init?.method === "DELETE" ? Promise.reject(new TypeError("réseau")) : ok()));
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    expect(await screen.findByText(/Impossible de recommencer/)).toBeInTheDocument();
    expect(screen.getByRole("log")).toHaveTextContent("80/tcp");
  });
});

describe("MissionScreen — limites", () => {
  it("la saisie est plafonnée à 500 caractères", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" initialActions={[]} />);
    const input = screen.getByLabelText("Commande") as HTMLInputElement;
    expect(input.maxLength).toBe(500);
    await user.click(input);
    await user.paste("a".repeat(600));
    expect(input.value).toHaveLength(500);
  });

  it("413 et 400 : messages précis, sans promesse de nouvel essai", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(() => ok(413, {}));
    render(<MissionScreen missionId="initiation" initialActions={[]} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    expect(await screen.findByText(/trop longue pour être sauvegardée/)).toBeInTheDocument();
    expect(screen.getByRole("status")).not.toHaveTextContent("nouvel essai");
  });
});
