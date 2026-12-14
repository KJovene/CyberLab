import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MISSIONS, trackHistory } from "./testing";

vi.mock("next/navigation", async () => {
  const React = await import("react");
  const { subscribeAddress } = await import("./testing");
  return {
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () => {
      const search = React.useSyncExternalStore(subscribeAddress, () => window.location.search);
      return React.useMemo(() => new URLSearchParams(search), [search]);
    },
  };
});

import { Catalogue } from "./Catalogue";

let restoreHistory: () => void;
beforeEach(() => {
  window.history.replaceState(null, "", "/missions");
  restoreHistory = trackHistory();
});
afterEach(() => {
  cleanup();
  restoreHistory();
});

const opener = () => screen.getByRole("button", { name: /^Filtres/ });

describe("panneau de filtres (téléphone)", () => {
  it("s'ouvre en dialogue nommé, focus dedans ; « Voir N missions » suit les filtres et referme ; focus rendu", async () => {
    const user = userEvent.setup();
    render(<Catalogue missions={MISSIONS} completedOn={{}} />);
    expect(opener()).toHaveAttribute("aria-expanded", "false");
    await user.click(opener());
    const sheet = screen.getByRole("dialog", { name: "Filtres" });
    expect(sheet).toHaveAttribute("aria-modal", "true");
    expect(opener()).toHaveAttribute("aria-expanded", "true");
    expect(sheet.contains(document.activeElement)).toBe(true);
    expect(within(sheet).getByRole("button", { name: "Voir 9 missions" })).toBeInTheDocument();

    const thematique = within(sheet).getByRole("group", { name: "Thématique" });
    await user.click(within(thematique).getByRole("checkbox", { name: /Linux et système/ }));
    expect(window.location.search).toBe("?thematique=linux");
    const niveau = within(sheet).getByRole("group", { name: "Niveau" });
    await user.click(within(niveau).getByRole("checkbox", { name: /Débutant/ }));
    expect(within(sheet).getByRole("button", { name: "Voir 1 mission" })).toBeInTheDocument();
    // Le bouton d'ouverture rappelle le nombre de valeurs choisies.
    expect(opener()).toHaveAccessibleName("Filtres · 2");

    await user.click(within(sheet).getByRole("button", { name: "Voir 1 mission" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener()).toHaveFocus();
  });

  it("Échap et « Fermer » referment ; le focus revient au bouton d'ouverture", async () => {
    const user = userEvent.setup();
    render(<Catalogue missions={MISSIONS} completedOn={{}} />);
    await user.click(opener());
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener()).toHaveFocus();

    await user.click(opener());
    await user.click(screen.getByRole("button", { name: "Fermer les filtres" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener()).toHaveFocus();
  });

  it("le focus reste piégé dans le panneau (Tab et Maj+Tab bouclent)", async () => {
    const user = userEvent.setup();
    render(<Catalogue missions={MISSIONS} completedOn={{}} />);
    await user.click(opener());
    const sheet = screen.getByRole("dialog", { name: "Filtres" });
    const voir = within(sheet).getByRole("button", { name: "Voir 9 missions" });
    voir.focus();
    await user.tab();
    expect(sheet.contains(document.activeElement)).toBe(true);
    expect(within(sheet).getByRole("button", { name: "Fermer les filtres" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(voir).toHaveFocus();
  });

  it("écran élargi (rotation) : le panneau se ferme, le focus va au premier bouton de la barre de filtres", async () => {
    const user = userEvent.setup();
    let onChange: ((e: { matches: boolean }) => void) | undefined;
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: (_: string, l: (e: { matches: boolean }) => void) => {
        onChange = l;
      },
      removeEventListener: () => {},
    }));
    try {
      render(<Catalogue missions={MISSIONS} completedOn={{}} />);
      await user.click(opener());
      // Au-delà de `md`, le bouton « Filtres » est masqué.
      opener().checkVisibility = () => false;
      act(() => onChange?.({ matches: true }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByRole("button", { name: /^Thématique/ })).toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("« Effacer les filtres » dans le panneau quand un filtre est actif", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/missions?niveau=4");
    render(<Catalogue missions={MISSIONS} completedOn={{}} />);
    await user.click(opener());
    const sheet = screen.getByRole("dialog", { name: "Filtres" });
    expect(within(sheet).getByRole("button", { name: "Voir 0 mission" })).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Effacer les filtres" }));
    expect(window.location.search).toBe("");
    expect(within(sheet).getByRole("button", { name: "Voir 9 missions" })).toBeInTheDocument();
  });
});
