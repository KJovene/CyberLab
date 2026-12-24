// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OtherPlayerError, ServiceUnavailableError } from "@/application/errors";
import { CANCELLED_LINE, CRASHING_LINE, PASSWORD_LINE } from "@/application/testing/FakeEngine";
import type { SavedRun } from "@/domain/run";
import { MISSION, TestServices, withServices } from "../testing";
import { STORAGE_PREFIX } from "../ui/panelLayout";
import { MissionScreen } from "./MissionScreen";

const STARTED_AT = "2026-12-08T13:32:00.000Z";
const savedRun = (...lines: string[]): SavedRun => ({ readable: true, startedAt: STARTED_AT, actions: lines.map((line) => ({ type: "cmd", line })) });

let services: TestServices;
beforeEach(() => {
  services = new TestServices();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function show(run: SavedRun | null = null) {
  const user = userEvent.setup();
  const view = render(
    <StrictMode>
      <MemoryRouter>{withServices(services, <MissionScreen playerId="1" mission={MISSION} run={run} />)}</MemoryRouter>
    </StrictMode>,
  );
  await waitFor(() => expect(view.container.querySelector("[data-hydrated=true]")).not.toBeNull());
  // Focus direct : jsdom place tout en (0, 0), un clic y toucherait la poignée des panneaux.
  const type = async (line: string) => {
    screen.getByLabelText("Commande").focus();
    await user.keyboard(`${line}{Enter}`);
  };
  return { ...view, user, type };
}

const log = () => screen.getByRole("log");
const saveStatus = () => screen.getAllByRole("status")[0];
const briefing = () => screen.getByText(/^Briefing/).closest("details");

describe("écran de mission", () => {
  it("affiche titre, périmètre, objectifs, puis l'indice et le briefing", async () => {
    await show();
    expect(screen.getByRole("heading", { level: 1, name: "Premier contact" })).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("Périmètre autorisé : 10.10.0.10");
    const objectives = screen.getByRole("region", { name: "Objectifs" });
    const hint = screen.getByRole("region", { name: "Indice" });
    expect(objectives.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(briefing()).toHaveTextContent("Ton ordre de mission.");
  });

  it("mode strict de React : une seule partie ouverte, libérée au départ", async () => {
    const { unmount } = await show();
    expect(services.engine.opened).toHaveLength(1);
    unmount();
    expect(services.engine.freed).toBe(1);
  });

  it("reprend une partie : terminal et objectifs restaurés, rien n'est renvoyé", async () => {
    const { container } = await show(savedRun("un"));
    expect(log()).toHaveTextContent(`un à ${STARTED_AT}`);
    expect(container.querySelectorAll('li[data-done="true"]')).toHaveLength(1);
    expect(services.runs.saves).toEqual([]);
  });

  it("le briefing se replie à la première commande et reste rouvrable", async () => {
    const { user, type } = await show();
    expect(briefing()).toHaveAttribute("open");
    await type("un");
    expect(briefing()).not.toHaveAttribute("open");
    await user.click(screen.getByText(/^Briefing/));
    expect(briefing()).toHaveAttribute("open");
    await type("ls");
    expect(briefing()).toHaveAttribute("open");
  });

  it("l'indice disparaît quand son objectif est rempli, et le bouton à la fin de la mission", async () => {
    const { user, type } = await show();
    await user.click(screen.getByRole("button", { name: "Demander un indice" }));
    expect(screen.getByRole("status", { name: "Dernier indice" })).toHaveTextContent(/^Indice 1\/3 – Lire/);
    await type("un");
    expect(screen.queryByRole("status", { name: "Dernier indice" })).toBeNull();
    await type("deux");
    expect(screen.queryByRole("button", { name: "Demander un indice" })).toBeNull();
    expect(screen.getByText("Mission accomplie !")).toBeInTheDocument();
  });

  it("onglets du téléphone : une section à la fois", async () => {
    const { user } = await show();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Mission", "Terminal", "Objectifs"]);
    const terminalZone = log().parentElement?.parentElement;
    expect(terminalZone).toHaveClass("hidden");
    await user.click(screen.getByRole("tab", { name: "Terminal" }));
    expect(screen.getByRole("tab", { name: "Terminal" })).toHaveAttribute("aria-selected", "true");
    expect(terminalZone).not.toHaveClass("hidden");
    expect(screen.getByRole("complementary")).toHaveClass("hidden");
  });
});

describe("mot de passe demandé", () => {
  const LABEL = "Mot de passe demandé : Password:";
  const SECRET = "Secret-du-test";

  it("ni l'écran, ni la page, ni les flèches ne le montrent", async () => {
    const { user, type } = await show();
    await type(PASSWORD_LINE);
    await user.keyboard(SECRET);
    expect(screen.getByLabelText(LABEL)).toHaveValue(SECRET);
    expect(document.documentElement.outerHTML).not.toContain(SECRET);
    await user.keyboard("{Enter}");
    expect(log()).toHaveTextContent(/Password:\s*su: Authentication failure/);
    expect(document.documentElement.outerHTML).not.toContain(SECRET);
    await user.keyboard("{ArrowUp}");
    expect(screen.getByLabelText("Commande")).toHaveValue(PASSWORD_LINE);
    await waitFor(() => expect(services.runs.saves.at(-1)?.lines).toEqual([PASSWORD_LINE, SECRET]));
  });

  it("partie reprise à ce moment-là : la saisie est masquée d'emblée ; Ctrl+C la quitte", async () => {
    const { user } = await show(savedRun(PASSWORD_LINE));
    const input = screen.getByLabelText(LABEL);
    expect(input).toHaveAttribute("type", "password");
    input.focus();
    await user.keyboard(`${SECRET}{Control>}c{/Control}`);
    expect(log()).toHaveTextContent("Password: ^C");
    expect(document.documentElement.outerHTML).not.toContain(SECRET);
    expect(screen.getByLabelText("Commande")).toHaveFocus();
    await waitFor(() => expect(services.runs.saves.at(-1)?.lines).toEqual([PASSWORD_LINE, "interrupt"]));
  });
});

describe("sauvegarde", () => {
  it("ligne annulée par le moteur : son message est affiché, rien n'est envoyé", async () => {
    const { type } = await show(savedRun("un"));
    await type(CANCELLED_LINE);
    expect(log()).toHaveTextContent(`${CANCELLED_LINE}ligne annulée`);
    expect(screen.queryByRole("alert")).toBeNull();
    await type("deux");
    await waitFor(() => expect(saveStatus()).toHaveTextContent("Sauvegardé"));
    expect(services.runs.saves.map((save) => save.lines)).toEqual([["un", "deux"]]);
  });

  it("enregistre après chaque commande", async () => {
    const { type } = await show(savedRun("un"));
    await type("deux");
    await waitFor(() => expect(saveStatus()).toHaveTextContent("Sauvegardé"));
    expect(services.runs.saves.map((save) => save.lines)).toEqual([["un", "deux"]]);
  });

  it("réseau coupé : la partie reste jouable et repart au retour du réseau", async () => {
    services.runs.answer({ kind: "unavailable", retryAfterMs: 0 });
    const { type } = await show();
    await type("un");
    await waitFor(() => expect(saveStatus()).toHaveTextContent("Sauvegarde impossible"));
    act(() => services.saves.retry());
    await waitFor(() => expect(saveStatus()).toHaveTextContent("Sauvegardé"));
  });

  it("session expirée : lien de reconnexion, puis tout part", async () => {
    services.runs.answer({ kind: "signedOut" });
    const { type } = await show();
    await type("un");
    const link = await screen.findByRole("link", { name: "reconnecte-toi dans un nouvel onglet" });
    expect(link).toHaveAttribute("href", "/connexion?reconnexion");
    await type("deux");
    await waitFor(() => expect(saveStatus()).toHaveTextContent("Sauvegardé"));
    expect(services.runs.saves.at(-1)?.lines).toEqual(["un", "deux"]);
  });
});

describe("recommencer", () => {
  it("Oui : partie effacée, terminal vide, briefing rouvert", async () => {
    const { user } = await show(savedRun("un"));
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    await waitFor(() => expect(log()).toBeEmptyDOMElement());
    expect(services.runs.resets).toEqual(["initiation"]);
    expect(briefing()).toHaveAttribute("open");
  });

  it("en échec : partie conservée et message précis", async () => {
    services.runs.resetError = new ServiceUnavailableError();
    const { user } = await show(savedRun("un"));
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    expect(await screen.findByText(/Impossible de recommencer/)).toBeInTheDocument();
    expect(log()).toHaveTextContent("un à");
  });
});

describe("partie sauvegardée illisible", () => {
  const unreadable: SavedRun = { readable: false, startedAt: STARTED_AT };
  const MESSAGE = "Cette partie sauvegardée n'a pas pu être relue.";

  it("ni terminal ni sauvegarde ; Recommencer ouvre une partie neuve", async () => {
    const { user, type } = await show(unreadable);
    expect(screen.getByText(MESSAGE)).toBeInTheDocument();
    expect(screen.queryByLabelText("Commande")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    await screen.findByLabelText("Commande");
    expect(services.runs.saves).toEqual([]);
    await type("un");
    await waitFor(() => expect(services.runs.saves).toMatchObject([{ lines: ["un"] }]));
  });

  it("Recommencer en échec : l'état d'erreur reste, rien n'est écrit", async () => {
    services.runs.resetError = new ServiceUnavailableError();
    const { user } = await show(unreadable);
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de recommencer");
    expect(screen.getByText(MESSAGE)).toBeInTheDocument();
    expect(services.runs.saves).toEqual([]);
  });
});

describe("autre joueur connecté", () => {
  const LINK = "Connecte-toi avec ton compte";

  it("Recommencer depuis cet onglet : refusé, expliqué, avec un lien pour changer de compte", async () => {
    services.runs.resetError = new OtherPlayerError();
    const { user } = await show(savedRun("un"));
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    await waitFor(() => expect(saveStatus()).toHaveTextContent("Tu es connecté avec un autre compte"));
    expect(screen.getByRole("link", { name: LINK })).toHaveAttribute("href", "/connexion?retour=%2Fmissions%2Finitiation&autre-compte");
    expect(log()).toHaveTextContent("un à");
  });

  it("partie illisible : même explication", async () => {
    services.runs.resetError = new OtherPlayerError();
    const { user } = await show({ readable: false, startedAt: STARTED_AT });
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    expect(await screen.findByRole("link", { name: LINK })).toBeInTheDocument();
  });
});

describe("arrêt du moteur", () => {
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));

  it("message affiché, partie restaurée ; il disparaît à l'action suivante", async () => {
    const { type } = await show();
    await type("un");
    await type(CRASHING_LINE);
    expect(await screen.findByRole("alert")).toHaveTextContent("Le moteur de jeu s'est arrêté");
    expect(log()).toHaveTextContent("un à");
    await type("deux");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("moteur impossible à charger : la connexion est en cause", async () => {
    services.engine.loadError = new Error("404");
    render(<MemoryRouter>{withServices(services, <MissionScreen playerId="1" mission={MISSION} run={null} />)}</MemoryRouter>);
    expect(await screen.findByRole("heading", { name: "Le moteur de jeu n'a pas pu se charger" })).toBeInTheDocument();
    expect(screen.getByText("Vérifie ta connexion, puis recharge la page.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recharger la page" })).toBeInTheDocument();
  });

  it("restauration impossible : « Recharger la page »", async () => {
    const { type } = await show();
    services.engine.failingOpens = 1;
    await type(CRASHING_LINE);
    expect(await screen.findByRole("heading", { name: "Le moteur de jeu ne répond plus" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Recharger la page" })).toBeInTheDocument();
  });
});

describe("sections redimensionnables", () => {
  const HANDLE = "Redimensionner le panneau latéral";

  /** Écran de `rem` × 16 px de large (jsdom n'a ni `matchMedia` ni `ResizeObserver`). */
  function screenWidth(rem: number) {
    vi.stubGlobal("matchMedia", (query: string) => {
      const min = Number(/min-width:\s*([\d.]+)rem/.exec(query)?.[1] ?? Number.NaN);
      return { matches: rem >= min, media: query, addEventListener() {}, removeEventListener() {} };
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  }

  it("sous `lg` : onglets, aucune poignée", async () => {
    screenWidth(50);
    await show();
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.getByRole("tablist")).toBeInTheDocument();
  });

  it.each([70, 85, 100])("ordinateur (%s rem) : poignée entre le terminal et le panneau latéral", async (rem) => {
    screenWidth(rem);
    const { type } = await show();
    const handle = screen.getByRole("separator", { name: HANDLE });
    expect(document.getElementById("panneau-principal")).toContainElement(log());
    expect(handle.compareDocumentPosition(screen.getByRole("complementary")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("complementary")).toContainElement(screen.getByRole("region", { name: "Objectifs" }));
    await type("un");
    expect(log()).toHaveTextContent("un à");
  });

  it("taille gardée corrompue : ignorée ; double-clic : oubliée", async () => {
    services.preferences.write(`${STORAGE_PREFIX}mission`, '{"panneau-principal":100,"panneau-lateral":0}');
    screenWidth(85);
    const { user } = await show();
    await user.dblClick(screen.getByRole("separator", { name: HANDLE }));
    expect(services.preferences.entries.size).toBe(0);
  });
});
