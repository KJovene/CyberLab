import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STORAGE_PREFIX } from "@/components/ui/panelLayout";
import { MissionScreen } from "./MissionScreen";

class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** Écran de `rem` × 16 px de large (`matchMedia` simulé ; jsdom n'en a pas). */
function screenWidth(rem: number) {
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = Number(/min-width:\s*([\d.]+)rem/.exec(query)?.[1] ?? Number.NaN);
    return { matches: rem >= min, media: query, addEventListener() {}, removeEventListener() {} };
  });
  vi.stubGlobal("ResizeObserver", NoResizeObserver);
}

const HANDLE = "Redimensionner le panneau latéral";

beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 200 })))));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("MissionScreen : sections redimensionnables", () => {
  it("sous `lg` (téléphone, tablette en hauteur) : onglets, aucune poignée", () => {
    screenWidth(50);
    render(<MissionScreen missionId="initiation" />);
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(screen.getByRole("complementary")).toBeInTheDocument();
  });

  it("sans matchMedia (rendu serveur) : la mise en page en CSS, sans poignée", () => {
    render(<MissionScreen missionId="initiation" />);
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  // Largeurs par défaut (20 / 26 / 30 rem) mesurées dans l'e2e : jsdom ne calcule aucune taille.
  it.each([70, 85, 100])("ordinateur (%s rem) : poignée entre la zone principale et le panneau latéral", (rem) => {
    screenWidth(rem);
    render(<MissionScreen missionId="initiation" />);
    const handle = screen.getByRole("separator", { name: HANDLE });
    const main = document.getElementById("panneau-principal")!;
    const side = document.getElementById("panneau-lateral")!;
    expect(main.compareDocumentPosition(handle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(handle.compareDocumentPosition(side) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(main).toContainElement(screen.getByRole("log", { name: "Sortie du terminal" }));
    expect(side).toContainElement(screen.getByRole("complementary"));
    expect(screen.getByRole("complementary")).toContainElement(screen.getByRole("region", { name: "Objectifs" }));
  });

  it("le terminal reste utilisable dans la zone principale", async () => {
    screenWidth(85);
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    // jsdom place tout en (0, 0) : un clic y tomberait dans la zone de saisie de la poignée. Focus direct.
    const input = screen.getByLabelText("Commande");
    input.focus();
    await user.type(input, "cat mission.txt{Enter}", { skipClick: true });
    expect(screen.getByRole("log", { name: "Sortie du terminal" })).toHaveTextContent("cat mission.txt");
  });

  it("une taille enregistrée corrompue est ignorée sans erreur", () => {
    localStorage.setItem(`${STORAGE_PREFIX}mission`, '{"panneau-principal":100,"panneau-lateral":0}');
    screenWidth(85);
    render(<MissionScreen missionId="initiation" />);
    expect(screen.getByRole("separator", { name: HANDLE })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Objectifs" })).toBeInTheDocument();
  });

  it("le double-clic sur la poignée oublie la taille enregistrée", async () => {
    localStorage.setItem(`${STORAGE_PREFIX}mission`, '{"panneau-principal":60,"panneau-lateral":40}');
    screenWidth(85);
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    await user.dblClick(screen.getByRole("separator", { name: HANDLE }));
    expect(localStorage.getItem(`${STORAGE_PREFIX}mission`)).toBeNull();
  });
});
