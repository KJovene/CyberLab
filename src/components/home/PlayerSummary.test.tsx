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
  it("missions restantes et rang suivant hors de portée : progression vers l'XP maximale des missions actuelles", () => {
    // Pentesteur (800) à 855 XP, 956 XP au plus : Expert (1500) est inatteignable, il reste 101 XP à gagner.
    render(<PlayerSummary username="zoe" totalXp={855} rank={rankFor(855)} maxXp={956} />);
    expect(
      screen.getByText("Encore 101 XP à gagner dans les missions actuelles. D'autres missions arriveront."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/pour devenir Expert/)).toBeNull();
    expect(screen.queryByText(/Toutes les missions terminées/)).toBeNull();
    // Barre : de 800 (rang actuel) à 956 (XP maximale), en Sodium (il reste à faire).
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("35");
    expect(bar.getAttribute("aria-valuetext")).toBe("Encore 101 XP à gagner dans les missions actuelles");
    expect(bar.firstElementChild).toHaveClass("bg-sodium");
    expect(bar.firstElementChild).toHaveStyle({ width: "35%" });
  });
  it("toutes terminées mais rang suivant encore atteignable (en rejouant) : objectif affiché, et « tout terminé »", () => {
    render(<PlayerSummary username="zoe" totalXp={600} rank={rankFor(600)} maxXp={956} allDone />);
    expect(screen.getByText("Encore 200 XP pour devenir Pentesteur")).toBeInTheDocument();
    // L'accueil n'a plus la grille des missions : le message « tout terminé » est toujours donné.
    expect(screen.getByText("Toutes les missions terminées. D'autres missions arriveront.")).toHaveClass("text-signal");
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuetext")).toBeNull();
    expect(bar.firstElementChild).toHaveClass("bg-sodium");
  });
  it("toutes terminées au rang maximal : rang et « tout terminé »", () => {
    render(<PlayerSummary username="zoe" totalXp={1600} rank={rankFor(1600)} maxXp={1819} allDone />);
    expect(screen.getByText("Rang maximal atteint")).toBeInTheDocument();
    expect(screen.getByText("Toutes les missions terminées. D'autres missions arriveront.")).toBeInTheDocument();
  });
  it("missions restantes : pas de message « tout terminé »", () => {
    render(<PlayerSummary username="zoe" totalXp={600} rank={rankFor(600)} maxXp={956} />);
    expect(screen.queryByText(/Toutes les missions terminées/)).toBeNull();
  });
});
