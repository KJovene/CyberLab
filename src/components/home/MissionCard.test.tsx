import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { Activity } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DashboardMission } from "@/server/progress";
import { MissionCard } from "./MissionCard";

const push = vi.fn();
const useRouter = vi.fn(() => ({ push }));
vi.mock("next/navigation", () => ({ useRouter: () => useRouter() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  push.mockReset();
});

const base: DashboardMission = {
  id: "initiation",
  title: "Premier contact",
  thematique: "decouverte",
  niveau: 1,
  format: "scenario",
  etiquettes: ["reconnaissance"],
  summary: "Un résumé.",
  order: 1,
  state: "nouvelle",
  run: null,
  updatedAt: null,
  completedAt: null,
  xp: 0,
  maxXp: 175,
  paths: { found: 0, total: 1 },
  fix: "a-faire",
};

function stubFetch(ok = true) {
  const fetchMock = vi.fn().mockResolvedValue({ ok, status: ok ? 200 : 500 });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("MissionCard", () => {
  it("mémorisée : mêmes props, pas de nouveau rendu (une frappe dans la recherche ne redessine pas les cartes)", () => {
    const { rerender } = render(<MissionCard mission={base} completedOn={null} />);
    const renders = useRouter.mock.calls.length;
    rerender(<MissionCard mission={base} completedOn={null} />);
    expect(useRouter.mock.calls.length).toBe(renders);
    rerender(<MissionCard mission={{ ...base }} completedOn={null} />);
    expect(useRouter.mock.calls.length).toBeGreaterThan(renders);
  });

  it("nouvelle : Commencer", () => {
    render(<MissionCard mission={base} />);
    expect(screen.getByRole("link", { name: "Commencer" }).getAttribute("href")).toBe("/missions/initiation");
    expect(screen.queryByRole("button", { name: "Recommencer" })).toBeNull();
  });

  it("aucun verrou : toute mission nouvelle se commence, sans « Réussis d'abord »", () => {
    render(<MissionCard mission={{ ...base, id: "serveur-oublie", title: "Le serveur oublié", order: 2, thematique: "reseau" }} />);
    expect(screen.getByRole("link", { name: "Commencer" }).getAttribute("href")).toBe("/missions/serveur-oublie");
    expect(screen.queryByText(/Réussis d'abord/)).toBeNull();
  });

  it("thématique : badge avec son libellé", () => {
    const { rerender } = render(<MissionCard mission={base} />);
    expect(screen.getByText("Découverte")).toBeInTheDocument();
    rerender(<MissionCard mission={{ ...base, thematique: "linux" }} />);
    expect(screen.getByText("Linux et système")).toBeInTheDocument();
  });

  it("niveau : libellé et pastilles sur 4, annoncé « Niveau n sur 4 »", () => {
    const { rerender } = render(<MissionCard mission={base} />);
    expect(screen.getByText("Débutant")).toBeInTheDocument();
    expect(screen.getByText("●○○○")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText(/Niveau 1 sur 4/)).toBeInTheDocument();
    rerender(<MissionCard mission={{ ...base, niveau: 4 }} />);
    expect(screen.getByText("Expert")).toBeInTheDocument();
    expect(screen.getByText("●●●●")).toBeInTheDocument();
    expect(screen.queryByText(/Difficulté/)).toBeNull();
  });

  it("statut « À faire », parcours et format sur une même ligne (« Premiers pas · 1/3 · Scénario »)", () => {
    const { rerender } = render(<MissionCard mission={base} />);
    expect(screen.getByText("À faire")).toBeInTheDocument();
    // XP à gagner avant la réussite.
    expect(screen.getByText("jusqu'à 175 XP")).toBeInTheDocument();
    expect(screen.getByText("Premiers pas · 1/3 · Scénario")).toBeInTheDocument();
    rerender(<MissionCard mission={{ ...base, id: "linux-droits", format: "outil" }} />);
    expect(screen.getByText("Bases Linux · 3/6 · Atelier outil")).toBeInTheDocument();
    // Hors parcours : le format seul sur cette ligne.
    rerender(<MissionCard mission={{ ...base, id: "atelier-inconnu" }} />);
    expect(screen.getByText("Scénario")).toBeInTheDocument();
    expect(screen.queryByText(/·\s*\d+\/\d+/)).toBeNull();
  });

  it("format hors de la rangée thématique / niveau (qui ne passe plus à la ligne pour lui seul)", () => {
    render(<MissionCard mission={{ ...base, id: "linux-droits", thematique: "linux" }} />);
    const row = screen.getByText("Linux et système").parentElement!;
    expect(row).not.toHaveTextContent("Scénario");
    expect(row).toHaveTextContent("Débutant");
  });

  it("densité : statut en texte (pas une pastille) sur la ligne de l'action, résumé sur deux lignes", () => {
    render(<MissionCard mission={base} />);
    const status = screen.getByText("À faire");
    expect(status.className).not.toMatch(/(^|\s)border/);
    const row = status.closest("[data-pied]");
    expect(row).not.toBeNull();
    expect(row).toContainElement(screen.getByRole("link", { name: "Commencer" }));
    expect(screen.getByText("Un résumé.")).toHaveClass("line-clamp-2");
  });

  it("étiquettes : 4 au plus, outils d'abord, le reste compté", () => {
    render(
      <MissionCard
        mission={{
          ...base,
          etiquettes: ["reconnaissance", "http", "fuite-information", "identifiants-faibles", "durcissement", "nmap", "curl"],
        }}
      />,
    );
    const list = screen.getByRole("list", { name: "Étiquettes" });
    const items = within(list).getAllByRole("listitem");
    expect(items.slice(0, 4).map((li) => li.textContent)).toEqual(["nmap", "curl", "Reconnaissance", "Requêtes HTTP"]);
    expect(items).toHaveLength(5);
    expect(within(list).getByText("+3")).toHaveAttribute("aria-hidden", "true");
    expect(within(list).getByText("et 3 autres")).toHaveClass("sr-only");
  });

  it("étiquettes : 4 au plus sans compteur quand tout tient", () => {
    render(<MissionCard mission={{ ...base, etiquettes: ["arborescence", "find"] }} />);
    expect(within(screen.getByRole("list", { name: "Étiquettes" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "find",
      "Arborescence et fichiers",
    ]);
  });

  it("en cours : progression, Reprendre, Recommencer en deux temps puis navigation", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch();
    render(<MissionCard mission={{ ...base, state: "en-cours", run: { done: 2, total: 5, captured: false } }} />);
    expect(screen.getByText("En cours · 2/5 objectifs")).toBeInTheDocument();
    expect(screen.getByText("jusqu'à 175 XP")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reprendre" }).getAttribute("href")).toBe("/missions/initiation");
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/missions/initiation"));
    expect(fetchMock).toHaveBeenCalledWith("/api/missions/initiation/run", { method: "DELETE" });
  });

  it("Recommencer : échec du DELETE, message et pas de navigation", async () => {
    const user = userEvent.setup();
    stubFetch(false);
    render(<MissionCard mission={{ ...base, state: "en-cours", run: { done: 1, total: 5, captured: false } }} />);
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible d'effacer la partie");
    expect(push).not.toHaveBeenCalled();
  });

  const done: DashboardMission = {
    ...base,
    state: "terminee",
    run: { done: 5, total: 5, captured: true },
    completedAt: "2026-12-08T10:00:00.000Z",
    xp: 100,
    paths: { found: 1, total: 1 },
  };

  it("terminée : chemins trouvés x/y et état de la correction", () => {
    const { rerender } = render(<MissionCard mission={{ ...done, paths: { found: 1, total: 2 } }} />);
    expect(screen.getByText("Chemins trouvés : 1/2")).toBeInTheDocument();
    expect(screen.getByText("Correction à faire")).toBeInTheDocument();
    rerender(<MissionCard mission={{ ...done, fix: "validee" }} />);
    expect(screen.getByText("Correction ✓")).toBeInTheDocument();
    expect(screen.queryByText("Correction à faire")).toBeNull();
    // Mission sans phase de correction : rien à annoncer.
    rerender(<MissionCard mission={{ ...done, fix: null }} />);
    expect(screen.queryByText(/^Correction/)).toBeNull();
    // Pas encore terminée : ni chemins ni correction.
    rerender(<MissionCard mission={{ ...base, state: "en-cours", run: { done: 2, total: 5, captured: false } }} />);
    expect(screen.queryByText(/Chemins trouvés/)).toBeNull();
    expect(screen.queryByText(/^Correction/)).toBeNull();
  });

  it("terminée : date, XP, Revoir et Rejouer en deux temps (DELETE puis navigation)", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch();
    render(<MissionCard mission={done} completedOn="08/12/2026" />);
    expect(screen.getByText("Terminée le 08/12/2026")).toBeInTheDocument();
    expect(screen.getByText("100 / 175 XP")).toBeInTheDocument();
    expect(screen.queryByText(/jusqu'à/)).toBeNull();
    expect(screen.getByRole("link", { name: "Revoir" }).getAttribute("href")).toBe("/missions/initiation");
    expect(screen.queryByRole("link", { name: "Reprendre" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Rejouer" }));
    expect(screen.getByText("Effacer ta partie terminée et rejouer ?")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Oui, rejouer" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/missions/initiation"));
    expect(fetchMock).toHaveBeenCalledWith("/api/missions/initiation/run", { method: "DELETE" });
    // La réussite et l'XP restent affichées.
    expect(screen.getByText("Terminée le 08/12/2026")).toBeInTheDocument();
    expect(screen.getByText("100 / 175 XP")).toBeInTheDocument();
  });

  it("Rejouer : Annuler n'efface rien", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch();
    render(<MissionCard mission={done} completedOn="08/12/2026" />);
    await user.click(screen.getByRole("button", { name: "Rejouer" }));
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Rejouer" })).toBeInTheDocument();
  });

  it("Rejouer : un seul DELETE malgré un double clic sur la confirmation", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch();
    render(<MissionCard mission={done} completedOn="08/12/2026" />);
    await user.click(screen.getByRole("button", { name: "Rejouer" }));
    await user.dblClick(screen.getByRole("button", { name: "Oui, rejouer" }));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("terminée sans partie conservée : Rejouer ouvre directement la mission (rien à effacer)", () => {
    render(<MissionCard mission={{ ...done, run: null }} completedOn="08/12/2026" />);
    expect(screen.queryByRole("link", { name: "Revoir" })).toBeNull();
    expect(screen.getByRole("link", { name: "Rejouer" }).getAttribute("href")).toBe("/missions/initiation");
  });

  it("terminée avec nouvelle partie en cours : badge gardé, Reprendre / Recommencer", () => {
    render(
      <MissionCard mission={{ ...done, run: { done: 1, total: 5, captured: false } }} completedOn="08/12/2026" />,
    );
    expect(screen.getByText("Terminée le 08/12/2026")).toBeInTheDocument();
    expect(screen.getByText("En cours · 1/5 objectifs")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reprendre" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recommencer" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Revoir" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rejouer" })).toBeNull();
  });

  it("page d'accueil gardée en mémoire (cacheComponents) : les boutons refonctionnent au retour", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch();
    const card = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <MissionCard mission={done} completedOn="08/12/2026" />
      </Activity>
    );
    const { rerender } = render(card("visible"));
    await user.click(screen.getByRole("button", { name: "Rejouer" }));
    await user.click(screen.getByRole("button", { name: "Oui, rejouer" }));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    // Navigation : l'accueil est masqué sans être démonté, puis réaffiché au retour.
    await act(async () => rerender(card("hidden")));
    await act(async () => rerender(card("visible")));
    const replay = screen.getByRole("button", { name: "Rejouer" });
    expect(replay).toBeEnabled();
    await user.click(replay);
    await user.click(screen.getByRole("button", { name: "Oui, rejouer" }));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
