import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConflictBar } from "./ConflictBar";

afterEach(cleanup);

describe("ConflictBar", () => {
  it("rien sans conflit", () => {
    const { container } = render(<ConflictBar conflict={null} onResolve={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("modifié ailleurs : deux actions explicites", async () => {
    const onResolve = vi.fn();
    render(<ConflictBar conflict="stale" onResolve={onResolve} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Ce fichier a été modifié ailleurs");
    await userEvent.click(screen.getByRole("button", { name: "Recharger la version enregistrée" }));
    await userEvent.click(screen.getByRole("button", { name: "Écraser avec ma version" }));
    expect(onResolve.mock.calls).toEqual([["reload"], ["overwrite"]]);
  });

  it("supprimé ou renommé ailleurs : abandonner ou recréer", async () => {
    const onResolve = vi.fn();
    render(<ConflictBar conflict="missing" onResolve={onResolve} />);
    expect(screen.getByRole("alert")).toHaveTextContent("supprimé ou renommé ailleurs");
    await userEvent.click(screen.getByRole("button", { name: "Abandonner mes modifications" }));
    await userEvent.click(screen.getByRole("button", { name: "Recréer le fichier avec ma version" }));
    expect(onResolve.mock.calls).toEqual([["reload"], ["overwrite"]]);
  });
});
