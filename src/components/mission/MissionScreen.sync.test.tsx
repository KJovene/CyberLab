import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunAction } from "@/engine/game/runActions";
import { MissionScreen } from "./MissionScreen";

const fetchMock = vi.fn();
const ok = (status = 200, body: unknown = {}) =>
  Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status }));
const calls = (method: string) => fetchMock.mock.calls.filter(([, init]) => init?.method === method);
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string) as { actions: RunAction[]; startedAt?: string };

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

  it("401 : lien de reconnexion dans un nouvel onglet, puis sauvegarde à la commande suivante", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementationOnce(() => ok(401, { error: "Connexion requise." }));
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    expect(await screen.findByText(/Ta session a expiré/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /reconnecte-toi dans un nouvel onglet/ });
    expect(link.getAttribute("target")).toBe("_blank");
    await user.type(screen.getByLabelText("Commande"), "pwd{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(2));
    expect(bodyOf(calls("PUT")[1]).actions).toHaveLength(4);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Sauvegardé"));
  });

  it("422 (rejeu hors budget) : partie trop longue à vérifier, recommencer la mission est suggéré ; nouvel essai à la commande suivante", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementationOnce(() => ok(422, { error: "Cette partie est trop lourde à vérifier." }));
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Cette partie est devenue trop longue à vérifier pour être sauvegardée : recommence la mission pour sauvegarder à nouveau ta progression.",
      ),
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("momentanément");
    // Un refus passager (processus de rejeu arrêté) reste possible : la commande suivante renvoie tout.
    await user.type(screen.getByLabelText("Commande"), "pwd{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Sauvegardé"));
  });

  it.each([[503, "Le serveur est occupé, réessaie dans un instant."]])("%i : sauvegarde momentanément impossible, nouvel essai à la commande suivante", async (status, error) => {
    const user = userEvent.setup();
    fetchMock.mockImplementationOnce(() => ok(status, { error }));
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Sauvegarde momentanément impossible — nouvel essai à ta prochaine commande.",
      ),
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("Recommence");
    await user.type(screen.getByLabelText("Commande"), "pwd{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Sauvegardé"));
  });

  it("409 : partie recommencée ailleurs, cet onglet n'envoie plus rien", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementationOnce(() => ok(409, { error: "Cette partie a été recommencée entre-temps.", code: "restarted" }));
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("recommencée dans un autre onglet"));
    await user.type(screen.getByLabelText("Commande"), "pwd{Enter}");
    await new Promise((r) => setTimeout(r, 50));
    expect(calls("PUT")).toHaveLength(1);
  });

  it("409 sur l'envoi keepalive (fermeture de la page) : aucun nouvel envoi ensuite", async () => {
    const user = userEvent.setup();
    // Premier envoi en échec : la commande reste à envoyer, aucune requête en cours.
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError("réseau")));
    fetchMock.mockImplementationOnce(() => ok(409, { error: "Cette partie a été recommencée entre-temps.", code: "restarted" }));
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Sauvegarde impossible"));
    await act(async () => window.dispatchEvent(new Event("pagehide")));
    expect((calls("PUT")[1][1] as RequestInit).keepalive).toBe(true);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("recommencée dans un autre onglet"));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(calls("PUT")).toHaveLength(2);
    await user.type(screen.getByLabelText("Commande"), "pwd{Enter}");
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(calls("PUT")).toHaveLength(2);
  });

  it("409 puis « Recommencer » en échec : la sauvegarde reste arrêtée", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((_u, init) =>
      init?.method === "DELETE" ? Promise.reject(new TypeError("réseau")) : ok(409, { error: "x", code: "restarted" }),
    );
    render(<MissionScreen missionId="initiation" initialActions={INITIAL} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("recommencée dans un autre onglet"));
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    expect(await screen.findByText(/Impossible de recommencer/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Commande"), "pwd{Enter}");
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(calls("PUT")).toHaveLength(1);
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

const SOLUTION = [
  "cat mission.txt",
  "nmap 10.10.0.10",
  "curl http://10.10.0.10/",
  'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
  "submit CYBERLAB{premier_contact_reussi}",
];
/** `{` et `[` ouvrent une touche spéciale pour user-event : doublés pour être tapés tels quels. */
const typed = (line: string) => `${line.replace(/[{[]/g, "$&$&")}{Enter}`;
const nextLink = () => screen.queryByRole("link", { name: /Mission suivante/ });

describe("MissionScreen — « Mission suivante » après l'enregistrement de la capture", () => {
  it("absente tant que la sauvegarde qui contient la capture n'a pas abouti", async () => {
    const user = userEvent.setup();
    const pending: (() => void)[] = [];
    fetchMock.mockImplementation(() => new Promise((r) => pending.push(() => r(new Response("{}", { status: 200 })))));
    render(<MissionScreen missionId="initiation" initialActions={[]} />);
    for (const cmd of SOLUTION) await user.type(screen.getByLabelText("Commande"), typed(cmd));
    expect(await screen.findByRole("region", { name: "Mission accomplie" })).toBeInTheDocument();
    // Premier envoi (une seule commande) en cours : la capture n'est pas encore enregistrée.
    expect(calls("PUT")).toHaveLength(1);
    expect(nextLink()).toBeNull();
    await act(async () => pending.shift()!());
    await waitFor(() => expect(calls("PUT")).toHaveLength(2));
    expect(bodyOf(calls("PUT")[1]).actions).toHaveLength(SOLUTION.length);
    expect(nextLink()).toBeNull();
    await act(async () => pending.shift()!());
    await waitFor(() => expect(nextLink()).toBeInTheDocument());
    expect(nextLink()!.getAttribute("href")).toBe("/missions/boulangerie");
  });

  it("sauvegarde en échec : absente, puis affichée quand une sauvegarde suivante aboutit", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(() => ok(500, {}));
    render(<MissionScreen missionId="initiation" initialActions={[]} />);
    for (const cmd of SOLUTION) await user.type(screen.getByLabelText("Commande"), typed(cmd));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Sauvegarde impossible"));
    expect(screen.getByRole("region", { name: "Mission accomplie" })).toBeInTheDocument();
    expect(nextLink()).toBeNull();
    fetchMock.mockImplementation(() => ok());
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() => expect(nextLink()).toBeInTheDocument());
  });

  it("partie capturée restaurée (déjà enregistrée) : affichée d'emblée, sans envoi", () => {
    render(<MissionScreen missionId="initiation" initialActions={SOLUTION.map((line) => ({ type: "cmd" as const, line }))} />);
    expect(nextLink()).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("MissionScreen — horloge de la partie (startedAt)", () => {
  const SERVER_START = "2026-12-08T13:32:00.000Z";
  const HEAD: RunAction = { type: "cmd", line: "curl -sI http://10.10.0.10/" };

  it("partie neuve : sa date de début (maintenant) part avec chaque sauvegarde, inchangée", async () => {
    const user = userEvent.setup();
    const before = Date.now();
    render(<MissionScreen missionId="initiation" />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(1));
    await user.type(screen.getByLabelText("Commande"), "pwd{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(2));
    const [first, second] = calls("PUT").map((c) => bodyOf(c).startedAt);
    expect(first).toBe(new Date(first!).toISOString());
    expect(new Date(first!).getTime()).toBeGreaterThanOrEqual(before);
    expect(new Date(first!).getTime()).toBeLessThanOrEqual(Date.now());
    expect(second).toBe(first);
  });

  it("partie reprise : horloge et sauvegardes partent de la date de début enregistrée par le serveur", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" initialActions={[HEAD]} startedAt={SERVER_START} />);
    expect(screen.getByRole("log")).toHaveTextContent("Date: Tue, 08 Dec 2026 13:32:01 GMT");
    await user.type(screen.getByLabelText("Commande"), "curl -sI http://10.10.0.10/{Enter}");
    expect(screen.getByRole("log")).toHaveTextContent("Date: Tue, 08 Dec 2026 13:32:02 GMT");
    await waitFor(() => expect(calls("PUT")).toHaveLength(1));
    expect(bodyOf(calls("PUT")[0]).startedAt).toBe(SERVER_START);
  });

  it("date retenue par le serveur différente : la partie est rejouée avec elle, puis sauvegardée avec elle", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((_u, init) => (init?.method === "PUT" ? ok(200, { done: 0, startedAt: SERVER_START }) : ok()));
    render(<MissionScreen missionId="initiation" />);
    await user.type(screen.getByLabelText("Commande"), "curl -sI http://10.10.0.10/{Enter}");
    // Rejouée avec la date du serveur : la première action s'exécute à SERVER_START + 1 s.
    await waitFor(() => expect(screen.getByRole("log")).toHaveTextContent("Date: Tue, 08 Dec 2026 13:32:01 GMT"));
    expect(calls("PUT")).toHaveLength(1);
    await user.type(screen.getByLabelText("Commande"), "curl -sI http://10.10.0.10/{Enter}");
    expect(screen.getByRole("log")).toHaveTextContent("Date: Tue, 08 Dec 2026 13:32:02 GMT");
    await waitFor(() => expect(calls("PUT")).toHaveLength(2));
    expect(bodyOf(calls("PUT")[1])).toEqual({ actions: [HEAD, HEAD], startedAt: SERVER_START });
  });

  it("même date que le serveur : la partie n'est pas rejouée", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((_u, init) => (init?.method === "PUT" ? ok(200, { done: 0, startedAt: SERVER_START }) : ok()));
    render(<MissionScreen missionId="initiation" initialActions={[HEAD]} startedAt={SERVER_START} />);
    const input = screen.getByLabelText("Commande");
    await user.type(input, "whoami{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(1));
    await act(async () => {});
    // Même champ (vue non recréée) ; l'historique du shell est conservé.
    expect(screen.getByLabelText("Commande")).toBe(input);
    await user.type(input, "{ArrowUp}");
    expect(input).toHaveValue("whoami");
  });

  it("Recommencer : la partie neuve a sa propre date de début", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" initialActions={[HEAD]} startedAt={SERVER_START} />);
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    const before = Date.now();
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    await waitFor(() => expect(calls("DELETE")).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("log")).not.toHaveTextContent("Date:"));
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(1));
    const startedAt = bodyOf(calls("PUT")[0]).startedAt!;
    expect(new Date(startedAt).getTime()).toBeGreaterThanOrEqual(before);
    expect(new Date(startedAt).getTime()).toBeLessThanOrEqual(Date.now());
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

describe("MissionScreen — partie sauvegardée illisible", () => {
  it("affiche l'état d'erreur, sans terminal ni sauvegarde", async () => {
    render(<MissionScreen missionId="initiation" unreadable />);
    expect(screen.getByText("Cette partie sauvegardée n'a pas pu être relue.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Commande")).toBeNull();
    expect(screen.getByRole("button", { name: "Recommencer" })).toBeInTheDocument();
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Recommencer : DELETE, puis une partie neuve qui se sauvegarde normalement", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" unreadable />);
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    await waitFor(() => expect(calls("DELETE")).toHaveLength(1));
    expect(calls("PUT")).toHaveLength(0);
    await user.type(await screen.findByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(1));
    expect(bodyOf(calls("PUT")[0]).actions).toEqual([{ type: "cmd", line: "whoami" }]);
  });

  it("Recommencer en échec : l'état d'erreur reste, rien n'est écrit", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(() => Promise.reject(new TypeError("réseau")));
    render(<MissionScreen missionId="initiation" unreadable />);
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    expect(await screen.findByText(/Impossible de recommencer/)).toBeInTheDocument();
    expect(screen.getByText("Cette partie sauvegardée n'a pas pu être relue.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Commande")).toBeNull();
    expect(calls("PUT")).toHaveLength(0);
  });
});

describe("MissionScreen — action inconnue restaurée", () => {
  it("est renvoyée telle quelle avec la commande suivante", async () => {
    const user = userEvent.setup();
    const foreign = { type: "fix", file: "/etc/nginx.conf" };
    render(<MissionScreen missionId="initiation" initialActions={[...INITIAL, foreign]} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    await waitFor(() => expect(calls("PUT")).toHaveLength(1));
    expect(bodyOf(calls("PUT")[0]).actions).toEqual([...INITIAL, foreign, { type: "cmd", line: "whoami" }]);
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
