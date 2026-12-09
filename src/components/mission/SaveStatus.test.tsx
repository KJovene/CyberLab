import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SaveStatus } from "./SaveStatus";

afterEach(cleanup);

describe("SaveStatus", () => {
  it("reste vide au repos", () => {
    render(<SaveStatus status="idle" />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
  it("signale l'erreur de sauvegarde", () => {
    render(<SaveStatus status="error" />);
    expect(screen.getByRole("status")).toHaveTextContent("Sauvegarde impossible — nouvel essai à ta prochaine commande");
  });
  it("affiche un message précis quand fourni", () => {
    render(<SaveStatus status="error" message="Trop lourd" />);
    expect(screen.getByRole("status")).toHaveTextContent("Trop lourd");
  });
  it("session expirée : reconnexion dans un nouvel onglet (les actions locales restent dans celui-ci)", () => {
    render(<SaveStatus status="expired" />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Ta session a expiré — reconnecte-toi dans un nouvel onglet, puis reviens ici : ta partie sera sauvegardée à ta prochaine commande.",
    );
    const link = screen.getByRole("link", { name: "reconnecte-toi dans un nouvel onglet" });
    expect(link.getAttribute("href")).toBe("/connexion");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });
});
