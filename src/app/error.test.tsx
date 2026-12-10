import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import ErrorPage from "./error";

afterEach(cleanup);

describe("page d'erreur", () => {
  it("message en français, sans détail technique (message, digest, pile)", () => {
    const error = Object.assign(new Error("SQLITE_BUSY: database is locked"), { digest: "123456789" });
    const { container } = render(<ErrorPage error={error} retry={() => {}} />);
    expect(screen.getByRole("heading", { level: 1, name: "Quelque chose s'est mal passé" })).toBeInTheDocument();
    expect(container).not.toHaveTextContent("SQLITE_BUSY");
    expect(container).not.toHaveTextContent("123456789");
    expect(container).not.toHaveTextContent(/at .*\(/);
  });

  it("« Réessayer » relance le rendu ; lien vers l'accueil", async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    render(<ErrorPage error={new Error("x")} retry={retry} />);
    const again = screen.getByRole("button", { name: "Réessayer" });
    expect(again.getAttribute("data-variant")).toBe("primary");
    await user.click(again);
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: "Retour aux missions" }).getAttribute("href")).toBe("/");
  });

  it("valeur lancée qui n'est pas une Error : même écran", () => {
    render(<ErrorPage error="boum" retry={() => {}} />);
    expect(screen.getByRole("heading", { name: "Quelque chose s'est mal passé" })).toBeInTheDocument();
  });
});
