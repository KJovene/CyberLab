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
});
