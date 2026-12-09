import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { FixReport } from "@/engine/game/fix";
import { FixReportView } from "./FixReportView";

afterEach(cleanup);

const r = (id: string, label: string, category: string, passed: boolean, detail?: string) => ({
  id,
  label,
  category,
  passed,
  ...(detail ? { detail } : {}),
});

const REFUSED: FixReport = {
  validated: false,
  attacks: [r("a1", "Lire le commentaire", "Fuite d'information", true), r("a2", "Deviner le mot de passe", "Force brute", false, "HTTP 200")],
  functional: [r("f1", "La page d'accueil s'affiche", "Site web", false, "HTTP 404")],
  hardening: [r("h1", "Mot de passe robuste", "Mots de passe", false)],
};

const VALIDATED: FixReport = {
  validated: true,
  attacks: [r("a1", "Lire le commentaire", "Fuite d'information", true)],
  functional: [r("f1", "La page d'accueil s'affiche", "Site web", true)],
  hardening: [r("h1", "Mot de passe robuste", "Mots de passe", true)],
};

const item = (name: string) => screen.getByText(name, { exact: false }).closest("li")!;

describe("FixReportView", () => {
  it("correction refusée : annoncée (alert), chaque test ✓ / ✗, catégorie de l'attaque qui passe encore", () => {
    render(<FixReportView report={REFUSED} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Correction refusée");
    expect(screen.getByRole("alert")).toHaveTextContent("1 attaque passe encore");
    expect(screen.getByRole("alert")).toHaveTextContent("le service ne fonctionne plus normalement pour ses utilisateurs légitimes");
    // Formulation neutre : valable pour un site web comme pour un serveur FTP ou SSH.
    expect(screen.getByRole("alert")).not.toHaveTextContent("le site");

    expect(item("Lire le commentaire")).toHaveAttribute("data-passed", "true");
    expect(item("Lire le commentaire")).toHaveTextContent("✓");
    expect(item("Lire le commentaire")).toHaveTextContent("bloquée");

    const failing = item("Deviner le mot de passe");
    expect(failing).toHaveAttribute("data-passed", "false");
    expect(failing).toHaveTextContent("✗");
    expect(failing).toHaveTextContent("l'attaque passe encore (Force brute)");
    expect(failing).toHaveTextContent("HTTP 200");

    const broken = item("La page d'accueil s'affiche");
    expect(broken).toHaveTextContent("✗");
    expect(broken).toHaveTextContent("ta correction a cassé ce service pour ses utilisateurs légitimes");
    expect(broken).toHaveTextContent("HTTP 404");

    expect(item("Mot de passe robuste")).toHaveTextContent("absent");
    // Les symboles sont doublés d'un texte pour les lecteurs d'écran.
    expect(within(failing).getByText("échec", { exact: false })).toHaveClass("sr-only");
  });

  it("correction validée : annoncée (status)", () => {
    render(<FixReportView report={VALIDATED} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Correction validée : toutes les attaques échouent et le service fonctionne toujours.");
    expect(item("Mot de passe robuste")).toHaveTextContent("présent");
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Attaques rejouées",
      "Fonctionnement pour les utilisateurs légitimes",
      "Renforcements (bonus facultatif)",
    ]);
  });

  it("vérification refusée (script en cours…) : seulement le message", () => {
    render(<FixReportView report={{ validated: false, attacks: [], functional: [], hardening: [], refused: "Un script est en cours." }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Un script est en cours.");
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });
});
