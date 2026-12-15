import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ pathname: "/", signOut: vi.fn() }));

vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/lib/auth-client", () => ({ authClient: { signOut: mocks.signOut } }));

import { AppShell } from "./AppShell";
import { MenuButton } from "./MenuButton";
import { RAIL_ID, SIDEBAR_STORAGE_KEY, resetSidebarStateForTests } from "./sidebarState";

beforeEach(() => {
  mocks.pathname = "/";
  localStorage.clear();
  resetSidebarStateForTests();
});
afterEach(cleanup);

function renderShell() {
  return render(
    <AppShell account={<span>alice</span>}>
      <header>
        <MenuButton />
        <h1>Page</h1>
      </header>
      <a href="#contenu">Lien de la page</a>
    </AppShell>,
  );
}

const rail = () => document.getElementById(RAIL_ID) as HTMLElement;
const railNav = () => within(rail()).getByRole("navigation", { name: "Navigation principale" });

describe("barre latérale", () => {
  it("affiche Accueil, Missions, Atelier et Paramètres, puis le joueur et la déconnexion", () => {
    renderShell();
    const nav = railNav();
    expect(within(nav).getAllByRole("link").map((l) => l.getAttribute("aria-label"))).toEqual(["Accueil", "Missions", "Atelier", "Paramètres"]);
    expect(within(nav).getByRole("link", { name: "Accueil" })).toHaveAttribute("href", "/");
    expect(within(nav).getByRole("link", { name: "Missions" })).toHaveAttribute("href", "/missions");
    expect(within(nav).getByRole("link", { name: "Atelier" })).toHaveAttribute("href", "/atelier");
    expect(within(nav).getByRole("link", { name: "Paramètres" })).toHaveAttribute("href", "/parametres");
    expect(within(rail()).getByText("alice")).toBeInTheDocument();
    expect(within(rail()).getByRole("button", { name: "Se déconnecter" })).toBeInTheDocument();
  });

  it.each([
    ["/", "Accueil"],
    ["/missions", "Missions"],
    ["/missions/initiation", "Missions"],
    ["/atelier", "Atelier"],
    ["/parametres", "Paramètres"],
  ])("sur %s, l'élément actif est %s", (pathname, active) => {
    mocks.pathname = pathname;
    renderShell();
    const links = within(railNav()).getAllByRole("link");
    for (const link of links) {
      const name = link.getAttribute("aria-label");
      if (name === active) expect(link).toHaveAttribute("aria-current", "page");
      else expect(link).not.toHaveAttribute("aria-current");
    }
  });

  it("le logo CyberLab ramène à l'accueil (dépliée comme réduite), avec un survol", async () => {
    mocks.pathname = "/missions";
    const user = userEvent.setup();
    renderShell();
    const home = within(rail()).getByRole("link", { name: "CyberLab — accueil" });
    expect(home).toHaveAttribute("href", "/");
    expect(home.className).toMatch(/(^|\s)hover:/);
    // Hors de la navigation principale : « Accueil » y reste le seul élément actif.
    expect(railNav()).not.toContainElement(home);
    expect(home).toContainElement(within(home).getByText("CyberLab"));
    await user.click(within(rail()).getByRole("button", { name: "Réduire la barre latérale" }));
    // Réduite : le même lien, avec le symbole seul.
    const reduced = within(rail()).getByRole("link", { name: "CyberLab — accueil" });
    expect(reduced).toHaveAttribute("href", "/");
    expect(within(reduced).getAllByTestId("logo-mark").length).toBeGreaterThan(0);
  });

  it("chaque élément a un état de survol (classe hover:)", () => {
    renderShell();
    for (const el of within(rail()).getAllByRole("link").concat(within(rail()).getAllByRole("button"))) {
      expect(el.className, el.textContent ?? "").toMatch(/(^|\s)hover:/);
    }
  });

  it("se réduit en colonne d'icônes, l'état est mémorisé et relu au montage suivant", async () => {
    const user = userEvent.setup();
    const { unmount } = renderShell();
    const toggle = within(rail()).getByRole("button", { name: "Réduire la barre latérale" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(rail()).not.toHaveAttribute("data-reduite");

    await user.click(toggle);
    expect(rail()).toHaveAttribute("data-reduite");
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("reduite");
    const expand = within(rail()).getByRole("button", { name: "Déplier la barre latérale" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    // Réduite : les libellés restent les noms accessibles (aria-label et infobulle).
    expect(within(railNav()).getByRole("link", { name: "Atelier" })).toHaveAttribute("aria-label", "Atelier");

    unmount();
    renderShell();
    expect(rail()).toHaveAttribute("data-reduite");
    await user.click(within(rail()).getByRole("button", { name: "Déplier la barre latérale" }));
    expect(rail()).not.toHaveAttribute("data-reduite");
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("ouverte");
  });
});

describe("tiroir (téléphone)", () => {
  async function openDrawer() {
    const user = userEvent.setup();
    renderShell();
    const menu = screen.getByRole("button", { name: "Menu" });
    expect(menu).toHaveAttribute("aria-expanded", "false");
    await user.click(menu);
    const dialog = screen.getByRole("dialog", { name: "Menu" });
    return { user, menu, dialog };
  }

  it("le bouton menu ouvre la navigation par-dessus la page, focus dans le tiroir", async () => {
    mocks.pathname = "/atelier";
    const { menu, dialog } = await openDrawer();
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(menu).toHaveAttribute("aria-expanded", "true");
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    const nav = within(dialog).getByRole("navigation", { name: "Navigation principale" });
    expect(within(nav).getByRole("link", { name: "Atelier" })).toHaveAttribute("aria-current", "page");
    expect(within(dialog).getByText("alice")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Se déconnecter" })).toBeInTheDocument();
    // Le reste de la page est inerte tant que le tiroir est ouvert.
    expect(screen.getByText("Lien de la page").closest("[inert]")).not.toBeNull();
  });

  it("garde le focus dans le tiroir (Tab et Maj+Tab bouclent)", async () => {
    const { user, dialog } = await openDrawer();
    const focusables = within(dialog)
      .getAllByRole("button")
      .concat(within(dialog).getAllByRole("link"))
      .filter((el) => !(el as HTMLButtonElement).disabled);
    expect(focusables.length).toBeGreaterThan(2);
    for (let i = 0; i < focusables.length + 2; i++) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    for (let i = 0; i < focusables.length + 2; i++) {
      await user.tab({ shift: true });
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
  });

  it("Échap ferme le tiroir et rend le focus au bouton menu", async () => {
    const { user, menu } = await openDrawer();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(menu).toHaveFocus();
    expect(screen.getByText("Lien de la page").closest("[inert]")).toBeNull();
  });

  it("la page derrière ne défile pas tant que le tiroir est ouvert ; le défilement revient à la fermeture", async () => {
    document.documentElement.style.overflow = "";
    document.body.style.overflow = "auto";
    const { user } = await openDrawer();
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.overflow).toBe("hidden");
    expect(screen.getByRole("dialog", { name: "Menu" }).className).toMatch(/(^|\s)overscroll-contain(\s|$)/);
    await user.keyboard("{Escape}");
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("auto");
    document.body.style.overflow = "";
  });

  it("le fond est le voile des thèmes (assombrit la page même en thème clair)", async () => {
    await openDrawer();
    expect(screen.getByTestId("fond-du-tiroir").className).toMatch(/(^|\s)bg-\(--voile\)(\s|$)/);
  });

  it("un clic sur le fond ferme le tiroir", async () => {
    const { user } = await openDrawer();
    await user.click(screen.getByTestId("fond-du-tiroir"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("le logo du tiroir ramène à l'accueil et referme le tiroir", async () => {
    mocks.pathname = "/atelier";
    const { dialog } = await openDrawer();
    const home = within(dialog).getByRole("link", { name: "CyberLab — accueil" });
    expect(home).toHaveAttribute("href", "/");
    expect(home.className).toMatch(/(^|\s)hover:/);
    const cancel = (e: MouseEvent) => e.preventDefault();
    document.addEventListener("click", cancel);
    await act(async () => {
      home.click();
    });
    document.removeEventListener("click", cancel);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("le bouton Fermer et le choix d'une page ferment le tiroir", async () => {
    const { user, dialog } = await openDrawer();
    await user.click(within(dialog).getByRole("button", { name: "Fermer le menu" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Menu" }));
    const again = screen.getByRole("dialog", { name: "Menu" });
    // jsdom ne navigue pas (navigation annulée) : le clic sur le lien suffit à refermer le tiroir.
    const cancel = (e: MouseEvent) => e.preventDefault();
    document.addEventListener("click", cancel);
    await act(async () => {
      within(again).getByRole("link", { name: "Atelier" }).click();
    });
    document.removeEventListener("click", cancel);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("bouton menu hors de l'application", () => {
  it("ne rend rien sans barre latérale (tests d'écrans isolés)", () => {
    render(<MenuButton />);
    expect(screen.queryByRole("button", { name: "Menu" })).toBeNull();
  });
});
