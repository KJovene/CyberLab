import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MissionScreen } from "./MissionScreen";

beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 200 })))));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MissionScreen", () => {
  it("l'indice périmé disparaît quand l'objectif change", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    const input = screen.getByLabelText("Commande");
    const run = async (cmd: string) => user.type(input, `${cmd}{Enter}`);

    await run("cat mission.txt");
    await user.click(screen.getByRole("button", { name: "Demander un indice" }));
    const hint = screen.getByRole("status", { name: "Dernier indice" });
    expect(hint).toHaveTextContent(/^Indice 1\/3 – /);

    await run("nmap 10.10.0.10");
    expect(screen.queryByRole("status", { name: "Dernier indice" })).not.toBeInTheDocument();
  });

  it("l'indice n'est plus affiché une fois la mission capturée", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    const input = screen.getByLabelText("Commande");
    await user.click(screen.getByRole("button", { name: "Demander un indice" }));
    for (const cmd of [
      "cat mission.txt",
      "nmap 10.10.0.10",
      "curl http://10.10.0.10/",
      'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
      "submit CYBERLAB{premier_contact_reussi}",
    ]) {
      await user.type(input, `${cmd}{Enter}`);
    }
    expect(screen.queryByRole("status", { name: "Dernier indice" })).not.toBeInTheDocument();
  });

  it("a un repère main et place l'indice juste après les objectifs, avant le guide", () => {
    render(<MissionScreen missionId="initiation" />);
    expect(screen.getByRole("main")).toBeInTheDocument();
    const objectifs = screen.getByRole("region", { name: "Objectifs" });
    const indice = screen.getByRole("region", { name: "Indice" });
    const guide = screen.getByRole("region", { name: "Guide" });
    expect(objectifs.compareDocumentPosition(indice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(indice.compareDocumentPosition(guide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("affiche le bandeau de périmètre", () => {
    render(<MissionScreen missionId="initiation" />);
    expect(screen.getByRole("note")).toHaveTextContent("Périmètre autorisé : 10.10.0.10");
  });

  it("le briefing est ouvert au départ, se replie à la première commande et reste rouvrable", async () => {
    const user = userEvent.setup();
    const { container } = render(<MissionScreen missionId="initiation" />);
    const details = container.querySelector("details")!;
    expect(details.open).toBe(true);
    await user.type(screen.getByLabelText("Commande"), "cat mission.txt{Enter}");
    expect(details.open).toBe(false);
    await user.click(screen.getByText(/^Briefing/));
    expect(details.open).toBe(true);
    await user.type(screen.getByLabelText("Commande"), "ls{Enter}");
    expect(details.open).toBe(true);
  });

  it("ordre du panneau : Objectifs, Guide, Briefing", () => {
    const { container } = render(<MissionScreen missionId="initiation" />);
    const objectifs = screen.getByRole("region", { name: "Objectifs" });
    const guide = screen.getByRole("region", { name: "Guide" });
    const briefing = container.querySelector("details")!;
    const follows = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(objectifs, guide)).toBe(true);
    expect(follows(guide, briefing)).toBe(true);
  });

  it("débrief : chemins trouvés dans les parties précédentes (serveur) ajoutés à ceux de la partie", () => {
    const capture = [
      "curl http://10.10.1.10/gestion/LISEZMOI.txt",
      'curl -d "identifiant=admin&motdepasse=admin123" http://10.10.1.10/gestion/connexion.php',
      "submit CYBERLAB{fournil_grand_ouvert}",
    ].map((line) => ({ type: "cmd" as const, line }));
    const { unmount } = render(<MissionScreen missionId="boulangerie" initialActions={capture} />);
    const debrief = screen.getByRole("region", { name: "Mission accomplie" });
    expect(debrief).toHaveTextContent("Il reste 1 chemin : Sauvegarde exposée");
    unmount();
    render(<MissionScreen missionId="boulangerie" initialActions={capture} pathsFound={["sauvegarde-exposee", "inconnu"]} />);
    const merged = screen.getByRole("region", { name: "Mission accomplie" });
    expect(merged).toHaveTextContent("Tu as trouvé tous les chemins vers le flag.");
    expect(merged).toHaveTextContent("Sauvegarde de configuration exposée");
    expect(merged).toHaveTextContent("LISEZMOI.txt oublié");
  });

  it("débrief après « Rejouer » : les chemins de la partie capturée précédente restent comptés", async () => {
    const user = userEvent.setup();
    const capture = [
      "curl http://10.10.1.10/gestion/LISEZMOI.txt",
      'curl -d "identifiant=admin&motdepasse=admin123" http://10.10.1.10/gestion/connexion.php',
      "submit CYBERLAB{fournil_grand_ouvert}",
    ].map((line) => ({ type: "cmd" as const, line }));
    render(<MissionScreen missionId="boulangerie" initialActions={capture} />);
    await user.click(screen.getByRole("button", { name: "Rejouer" }));
    await screen.findByLabelText("Commande");
    expect(screen.queryByRole("region", { name: "Mission accomplie" })).toBeNull();
    for (const cmd of [
      "curl http://10.10.1.10/sauvegardes/site-config.bak",
      'curl -d "identifiant=martin&motdepasse=Chouquette1987" http://10.10.1.10/gestion/connexion.php',
      "submit CYBERLAB{fournil_grand_ouvert}",
    ]) {
      await user.type(screen.getByLabelText("Commande"), `${cmd.replace(/[{[]/g, (c) => c + c)}{Enter}`);
    }
    expect(screen.getByRole("region", { name: "Mission accomplie" })).toHaveTextContent("Tu as trouvé tous les chemins vers le flag.");
  });
});
