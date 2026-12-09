import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SaveStatus } from "./SaveStatus";

afterEach(cleanup);

describe("SaveStatus", () => {
  it("reste vide au repos", () => {
    render(<SaveStatus status="idle" missionId="initiation" />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
  it("signale l'erreur de sauvegarde", () => {
    render(<SaveStatus status="error" missionId="initiation" />);
    expect(screen.getByRole("status")).toHaveTextContent("Sauvegarde impossible — nouvel essai à ta prochaine commande");
  });
  it("affiche un message précis quand fourni", () => {
    render(<SaveStatus status="error" message="Trop lourd" missionId="initiation" />);
    expect(screen.getByRole("status")).toHaveTextContent("Trop lourd");
  });
  it("session expirée : lien de reconnexion avec retour", () => {
    render(<SaveStatus status="expired" missionId="initiation" />);
    expect(screen.getByRole("status")).toHaveTextContent("Ta session a expiré — reconnecte-toi");
    expect(screen.getByRole("link", { name: /reconnecte-toi/ }).getAttribute("href")).toBe("/connexion?retour=/missions/initiation");
  });
});
