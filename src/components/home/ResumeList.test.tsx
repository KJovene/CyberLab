import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MISSIONS } from "@/components/catalogue/testing";
import type { DashboardMission } from "@/server/progress";
import { resumable, ResumeList } from "./ResumeList";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(cleanup);

const inProgress = (id: string, updatedAt: number, done = 1): Partial<DashboardMission> & { id: string } => ({
  id,
  state: "en-cours",
  run: { done, total: 5, captured: false },
  updatedAt,
});

/** Les 9 missions du catalogue, toutes à faire, puis les changements donnés (par identifiant). */
function dashboard(...changes: (Partial<DashboardMission> & { id: string })[]): DashboardMission[] {
  const fresh = MISSIONS.map((m) => ({ ...m, state: "nouvelle" as const, run: null, updatedAt: null, completedAt: null, xp: 0 }));
  return fresh.map((m) => ({ ...m, ...changes.find((c) => c.id === m.id) }));
}

const titles = () => within(screen.getByRole("region", { name: "Reprendre" })).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

describe("ResumeList", () => {
  it("missions en cours, la plus récemment jouée d'abord, chacune avec « Reprendre »", () => {
    render(<ResumeList missions={dashboard(inProgress("boulangerie", 1_000), inProgress("linux-droits", 3_000), inProgress("initiation", 2_000))} />);
    expect(screen.getByRole("heading", { level: 2, name: "Reprendre" })).toBeInTheDocument();
    expect(titles()).toEqual(["Droits et comptes", "Premier contact", "La boulangerie en ligne"]);
    const card = screen.getByRole("group", { name: "Droits et comptes" });
    expect(within(card).getByRole("link", { name: "Reprendre" })).toHaveAttribute("href", "/missions/linux-droits");
    expect(within(card).getByText("En cours · 1/5 objectifs")).toBeInTheDocument();
  });

  it("trois au plus", () => {
    render(
      <ResumeList
        missions={dashboard(
          inProgress("initiation", 1_000),
          inProgress("boulangerie", 4_000),
          inProgress("serveur-oublie", 2_000),
          inProgress("linux-script", 3_000),
        )}
      />,
    );
    expect(titles()).toEqual(["La boulangerie en ligne", "Automatiser", "Le serveur oublié"]);
  });

  it("rien en cours : le bloc n'est pas affiché", () => {
    const { container } = render(<ResumeList missions={dashboard()} />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("heading", { name: "Reprendre" })).toBeNull();
  });

  it("seulement les missions « en cours » : ni à faire, ni terminées (même rejouées)", () => {
    const replay: Partial<DashboardMission> & { id: string } = {
      id: "linux-reperes",
      state: "terminee",
      run: { done: 1, total: 5, captured: false },
      updatedAt: 9_000,
      completedAt: "2026-12-08T10:00:00.000Z",
    };
    expect(resumable(dashboard(replay, inProgress("linux-droits", 1_000))).map((m) => m.id)).toEqual(["linux-droits"]);
    expect(resumable(dashboard(replay))).toEqual([]);
  });
});
