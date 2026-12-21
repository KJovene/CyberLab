// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { SyncFailure, SyncState } from "@/application/RunSynchronizer";
import { SaveStatus } from "./SaveStatus";

afterEach(cleanup);

const show = (state: SyncState) => {
  render(<SaveStatus state={state} missionPath="/missions/initiation" />);
  return screen.getByRole("status");
};

describe("SaveStatus", () => {
  it.each(["idle", "saving"] as const)("reste vide : %s", (status) => {
    expect(show({ status })).toBeEmptyDOMElement();
  });

  it("confirme la sauvegarde", () => {
    expect(show({ status: "saved" })).toHaveTextContent("Sauvegardé");
  });

  it.each<[SyncFailure, string]>([
    ["unavailable", "Sauvegarde impossible pour l'instant. Nouvel essai automatique."],
    ["otherPlayer", "Tu es connecté avec un autre compte : cette partie n'est plus sauvegardée. Connecte-toi avec ton compte pour la reprendre."],
    ["tooLong", "Cette partie est trop longue pour être sauvegardée."],
    ["tooHeavy", "Cette partie est devenue trop longue à vérifier pour être sauvegardée"],
    ["invalid", "Une commande de cette partie est invalide"],
    ["restarted", "Cette partie a été recommencée dans un autre onglet"],
    ["resetFailed", "Impossible de recommencer — vérifie ta connexion et réessaie."],
  ])("explique l'échec : %s", (reason, message) => {
    expect(show({ status: "error", reason })).toHaveTextContent(message);
  });

  it("session expirée : reconnexion dans un nouvel onglet, sans seconde copie de la mission", () => {
    expect(show({ status: "expired" })).toHaveTextContent(
      "Ta session a expiré — reconnecte-toi dans un nouvel onglet, puis reviens ici : ta partie se sauvegardera toute seule.",
    );
    const link = screen.getByRole("link", { name: "reconnecte-toi dans un nouvel onglet" });
    expect(link).toHaveAttribute("href", "/connexion?reconnexion");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener");
  });
});
