// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RestartButton } from "./RestartButton";

afterEach(cleanup);

describe("RestartButton", () => {
  it("demande confirmation avant d'agir", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(async () => {});
    render(<RestartButton onConfirm={onConfirm} />);
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByText("Tout effacer et recommencer ?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Oui, recommencer" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
  it("Annuler referme sans agir", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(async () => {});
    render(<RestartButton onConfirm={onConfirm} />);
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Recommencer" })).toBeInTheDocument();
  });
});
