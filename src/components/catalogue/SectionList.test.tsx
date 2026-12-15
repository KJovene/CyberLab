import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Section } from "@/catalogue/filters";
import type { DashboardMission } from "@/server/progress";
import { SECTION_LIMIT, SectionList } from "./SectionList";
import { MISSIONS } from "./testing";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(cleanup);

/** `n` missions web hors parcours. */
const web = (n: number): DashboardMission[] =>
  Array.from({ length: n }, (_, i) => ({ ...MISSIONS[1], id: `web-${i + 1}`, title: `Web ${i + 1}`, order: 30 + i }));

const thematique = (items: DashboardMission[]): Section<DashboardMission> => ({
  kind: "thematique",
  id: "web",
  titre: "Web",
  description: "Sites et applications.",
  items,
});

const titlesIn = (name: string) =>
  within(screen.getByRole("region", { name })).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

describe("SectionList", () => {
  it("section de thématique : 6 cartes au plus, puis « Voir toutes les missions … »", () => {
    render(<SectionList sections={[thematique(web(8))]} completedOn={{}} onShowThematique={() => {}} />);
    expect(SECTION_LIMIT).toBe(6);
    expect(titlesIn("Web")).toEqual(["Web 1", "Web 2", "Web 3", "Web 4", "Web 5", "Web 6"]);
    const link = within(screen.getByRole("region", { name: "Web" })).getByRole("link", { name: "Voir toutes les missions Web" });
    // Sans JavaScript ou dans un nouvel onglet : l'adresse du filtre.
    expect(link).toHaveAttribute("href", "/missions?thematique=web");
    // Survol visible (fond et soulignement) ; lien natif avec adresse : curseur pointeur du navigateur.
    expect(link.tagName).toBe("A");
    expect(link.className).toMatch(/(^|\s)hover:bg-trait\/20(\s|$)/);
    expect(link.className).toMatch(/(^|\s)hover:underline(\s|$)/);
  });

  it("section de thématique de 6 missions ou moins : toutes, sans lien", () => {
    render(<SectionList sections={[thematique(web(6))]} completedOn={{}} onShowThematique={() => {}} />);
    expect(titlesIn("Web")).toHaveLength(6);
    expect(screen.queryByRole("link", { name: /^Voir toutes les missions/ })).toBeNull();
  });

  it("section de parcours : jamais tronquée", () => {
    const parcours: Section<DashboardMission> = {
      kind: "parcours",
      id: "bases-linux",
      titre: "Bases Linux",
      description: "Le poste Linux.",
      items: web(8),
    };
    render(<SectionList sections={[parcours]} completedOn={{}} onShowThematique={() => {}} />);
    expect(titlesIn("Bases Linux")).toHaveLength(8);
    expect(screen.queryByRole("link", { name: /^Voir toutes les missions/ })).toBeNull();
  });

  it("clic sur « Voir toutes les missions … » : filtre appliqué par la page ; clic modifié laissé au navigateur", async () => {
    const user = userEvent.setup();
    const show = vi.fn();
    render(<SectionList sections={[thematique(web(7))]} completedOn={{}} onShowThematique={show} />);
    const link = screen.getByRole("link", { name: "Voir toutes les missions Web" });
    // Nouvel onglet : la page ne fait rien (le navigateur suit le lien).
    link.addEventListener("click", (e) => e.preventDefault());
    await user.keyboard("{Control>}");
    await user.click(link);
    await user.keyboard("{/Control}");
    expect(show).not.toHaveBeenCalled();
    await user.click(link);
    expect(show).toHaveBeenCalledWith("web");
  });
});
