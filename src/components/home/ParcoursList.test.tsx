import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MISSIONS } from "@/components/catalogue/testing";
import type { DashboardMission } from "@/server/progress";
import { ParcoursList } from "./ParcoursList";

afterEach(cleanup);

const done: Partial<DashboardMission> = {
  state: "terminee",
  run: { done: 5, total: 5, captured: true },
  completedAt: "2026-12-08T10:00:00.000Z",
};
const started: Partial<DashboardMission> = { state: "en-cours", run: { done: 1, total: 5, captured: false }, updatedAt: 1_000 };

/** Les 9 missions du catalogue, toutes à faire, puis l'état donné à certaines (par identifiant). */
function dashboard(states: Record<string, Partial<DashboardMission>> = {}): DashboardMission[] {
  return MISSIONS.map((m) => ({ ...m, state: "nouvelle" as const, run: null, updatedAt: null, completedAt: null, xp: 0, ...states[m.id] }));
}

const parcours = (name: string) => screen.getByRole("group", { name });

describe("ParcoursList", () => {
  it("chaque parcours : progression (« 2/6 terminées » et barre), lien vers la prochaine mission non terminée", () => {
    // Catalogue de test : deux missions Linux terminées, la troisième en cours.
    render(<ParcoursList missions={MISSIONS} />);
    expect(screen.getByRole("heading", { level: 2, name: "Tes parcours" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Premiers pas", "Bases Linux"]);

    const linux = parcours("Bases Linux");
    expect(linux).toHaveTextContent("2/6 terminées");
    const bar = within(linux).getByRole("progressbar", { name: "Progression du parcours Bases Linux" });
    expect(bar).toHaveAttribute("aria-valuenow", "2");
    expect(bar).toHaveAttribute("aria-valuemax", "6");
    expect(bar).toHaveAttribute("aria-valuetext", "2 missions terminées sur 6");
    expect(within(linux).getByRole("link", { name: "Continuer : Droits et comptes" })).toHaveAttribute("href", "/missions/linux-droits");

    // Parcours pas encore commencé : « Commencer » sa première mission.
    const premiers = parcours("Premiers pas");
    expect(premiers).toHaveTextContent("0/3 terminées");
    expect(within(premiers).getByRole("link", { name: "Commencer : Premier contact" })).toHaveAttribute("href", "/missions/initiation");
  });

  it("prochaine mission : la première non terminée dans l'ordre du parcours, même si une suivante est en cours", () => {
    render(<ParcoursList missions={dashboard({ initiation: done, "serveur-oublie": started })} />);
    const premiers = parcours("Premiers pas");
    expect(premiers).toHaveTextContent("1/3 terminées");
    expect(within(premiers).getByRole("link", { name: "Continuer : La boulangerie en ligne" })).toHaveAttribute(
      "href",
      "/missions/boulangerie",
    );
    // Une mission en cours suffit à dire le parcours commencé.
    render(<ParcoursList missions={dashboard({ "linux-script": started })} />);
    expect(screen.getAllByRole("link", { name: "Continuer : Premiers pas sur le poste" })).toHaveLength(1);
  });

  it("parcours terminé : marqué « Terminé », lien vers sa section de la page Missions", () => {
    render(<ParcoursList missions={dashboard({ initiation: done, boulangerie: done, "serveur-oublie": done })} />);
    const premiers = parcours("Premiers pas");
    expect(premiers).toHaveTextContent("3/3 terminées");
    expect(within(premiers).getByText("Terminé")).toHaveClass("text-signal");
    expect(within(premiers).queryByRole("link", { name: /^(Continuer|Commencer) :/ })).toBeNull();
    const link = within(premiers).getByRole("link", { name: "Voir le parcours" });
    expect(link).toHaveAttribute("href", "/missions#parcours-premiers-pas");
    expect(link).toHaveAccessibleDescription("Premiers pas");
    // Les autres parcours ne sont pas marqués terminés.
    expect(within(parcours("Bases Linux")).queryByText("Terminé")).toBeNull();
  });

  it("nouveau joueur (toutes les missions à faire) : « Premiers pas » mis en avant comme point de départ", () => {
    render(<ParcoursList missions={dashboard()} />);
    const premiers = parcours("Premiers pas");
    expect(within(premiers).getByText("Commence ici")).toBeInTheDocument();
    expect(within(premiers).getByRole("link", { name: "Commencer : Premier contact" })).toHaveAttribute("data-variant", "primary");
    const linux = parcours("Bases Linux");
    expect(within(linux).queryByText("Commence ici")).toBeNull();
    expect(within(linux).getByRole("link", { name: "Commencer : Premiers pas sur le poste" })).toHaveAttribute("data-variant", "secondary");
  });

  it("joueur qui a commencé (une mission en cours ou terminée) : plus de mise en avant", () => {
    render(<ParcoursList missions={dashboard({ "linux-droits": started })} />);
    expect(screen.queryByText("Commence ici")).toBeNull();
    for (const link of screen.getAllByRole("link", { name: /^(Continuer|Commencer) :/ })) {
      expect(link).toHaveAttribute("data-variant", "secondary");
    }
  });

  it("tout terminé : chaque parcours marqué « Terminé »", () => {
    const all = Object.fromEntries(MISSIONS.map((m) => [m.id, done]));
    render(<ParcoursList missions={dashboard(all)} />);
    expect(screen.getAllByText("Terminé")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: /^(Continuer|Commencer) :/ })).toBeNull();
    expect(screen.queryByText("Commence ici")).toBeNull();
  });

  it("lien « Toutes les missions » vers la page Missions", () => {
    render(<ParcoursList missions={MISSIONS} />);
    expect(screen.getByRole("link", { name: "Toutes les missions" })).toHaveAttribute("href", "/missions");
  });
});
