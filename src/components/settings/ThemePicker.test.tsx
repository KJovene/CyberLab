import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_STORAGE_KEY } from "@/lib/themes";
import { ThemePicker } from "./ThemePicker";

const fetchMock = vi.fn();
const ok = () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } });

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  fetchMock.mockReset().mockImplementation(async () => ok());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ThemePicker", () => {
  it("groupe de boutons radio nommé, un par thème, le thème du compte coché", () => {
    document.documentElement.dataset.theme = "minuit";
    render(<ThemePicker initialTheme="minuit" />);
    const group = screen.getByRole("radiogroup", { name: "Thème" });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(5);
    for (const name of ["CyberLab", "Noir absolu", "Minuit", "Clair", "Clair contrasté"]) {
      expect(within(group).getByRole("radio", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("radio", { name: "Minuit" })).toBeChecked();
  });

  it("chaque aperçu est rendu avec les couleurs de son thème", () => {
    render(<ThemePicker initialTheme="cyberlab" />);
    const previews = document.querySelectorAll("[data-theme-preview]");
    expect([...previews].map((p) => p.getAttribute("data-theme"))).toEqual([
      "cyberlab",
      "noir",
      "minuit",
      "clair",
      "clair-contraste",
    ]);
  });

  it("choisir un thème l'applique tout de suite et l'enregistre", async () => {
    render(<ThemePicker initialTheme="cyberlab" />);
    await userEvent.click(screen.getByRole("radio", { name: "Clair contrasté" }));
    expect(document.documentElement.dataset.theme).toBe("clair-contraste");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("clair-contraste");
    expect(screen.getByRole("radio", { name: "Clair contrasté" })).toBeChecked();
    expect(fetchMock).toHaveBeenCalledWith("/api/settings", expect.objectContaining({ method: "PUT" }));
    expect(await screen.findByText("Thème enregistré sur ton compte.")).toBeInTheDocument();
  });

  it("au clavier : les flèches passent d'un thème à l'autre", async () => {
    document.documentElement.dataset.theme = "cyberlab";
    render(<ThemePicker initialTheme="cyberlab" />);
    screen.getByRole("radio", { name: "CyberLab" }).focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: "Noir absolu" })).toBeChecked();
    expect(document.documentElement.dataset.theme).toBe("noir");
  });

  it("échec de l'enregistrement : le dit, le thème reste appliqué sur l'appareil", async () => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
    render(<ThemePicker initialTheme="cyberlab" />);
    await userEvent.click(screen.getByRole("radio", { name: "Minuit" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Thème appliqué sur cet appareil, mais pas enregistré sur ton compte. Vérifie ta connexion puis choisis-le à nouveau.",
      ),
    );
    expect(document.documentElement.dataset.theme).toBe("minuit");
  });

  it("suit un thème appliqué ailleurs (thème du compte reçu après l'affichage)", async () => {
    const { applyTheme } = await import("./theme-client");
    document.documentElement.dataset.theme = "cyberlab";
    render(<ThemePicker initialTheme="cyberlab" />);
    act(() => applyTheme("clair"));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Clair" })).toBeChecked());
  });
});
