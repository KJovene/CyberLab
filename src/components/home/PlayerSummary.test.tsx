import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { rankFor } from "@/engine/game/scoring";
import { PlayerSummary } from "./PlayerSummary";

afterEach(cleanup);

describe("PlayerSummary", () => {
  it("Recrue à 0 XP : barre à 0, objectif Apprenti", () => {
    render(<PlayerSummary username="zoe" totalXp={0} rank={rankFor(0)} />);
    expect(screen.getByText("Recrue")).toBeInTheDocument();
    expect(screen.getByText("0 XP")).toBeInTheDocument();
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    expect(screen.getByText("Encore 150 XP pour devenir Apprenti")).toBeInTheDocument();
  });
  it("progression partielle", () => {
    render(<PlayerSummary username="zoe" totalXp={100} rank={rankFor(100)} />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("67");
    expect(screen.getByText("Encore 50 XP pour devenir Apprenti")).toBeInTheDocument();
  });
  it("rang maximal", () => {
    render(<PlayerSummary username="zoe" totalXp={2000} rank={rankFor(2000)} />);
    expect(screen.getByText("Rang maximal atteint")).toBeInTheDocument();
  });
  it("toutes les missions terminées et rang suivant hors de portée : d'autres missions arriveront", () => {
    // 956 XP au plus avec les missions actuelles : Expert (1500) est inatteignable.
    render(<PlayerSummary username="zoe" totalXp={855} rank={rankFor(855)} maxXp={956} allDone />);
    expect(screen.getByText("Toutes les missions terminées. D'autres missions arriveront.")).toBeInTheDocument();
    expect(screen.queryByText(/pour devenir Expert/)).toBeNull();
    // Pas de progression vers un rang inatteignable : barre pleine, en Signal.
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("100");
    expect(bar.getAttribute("aria-valuetext")).toBe("Toutes les missions terminées");
    expect(bar.firstElementChild).toHaveClass("bg-signal");
    expect(bar.firstElementChild).toHaveStyle({ width: "100%" });
  });
  it("toutes terminées mais rang suivant encore atteignable (en rejouant) : objectif affiché", () => {
    render(<PlayerSummary username="zoe" totalXp={600} rank={rankFor(600)} maxXp={956} allDone />);
    expect(screen.getByText("Encore 200 XP pour devenir Pentesteur")).toBeInTheDocument();
    expect(screen.queryByText(/D'autres missions arriveront/)).toBeNull();
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuetext")).toBeNull();
    expect(bar.firstElementChild).toHaveClass("bg-sodium");
  });
});
