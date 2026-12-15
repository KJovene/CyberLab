import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CODE_TOKEN_NAMES } from "@/components/ui/tokens";
import { THEME_STORAGE_KEY, themes } from "@/lib/themes";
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
    expect(radios).toHaveLength(13);
    for (const t of themes) expect(within(group).getByRole("radio", { name: t.name })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Minuit" })).toBeChecked();
  });

  it("chaque tuile a un survol visible, la tuile cochée aussi (fond plus marqué, comme le fichier ouvert)", () => {
    document.documentElement.dataset.theme = "minuit";
    render(<ThemePicker initialTheme="minuit" />);
    const tile = (name: string) => screen.getByRole("radio", { name }).closest("label")!;
    expect(tile("Minuit").className).toMatch(/(^|\s)hover:bg-trait\/40(\s|$)/);
    expect(tile("Clair").className).toMatch(/(^|\s)hover:bg-trait\/20(\s|$)/);
    for (const name of ["Minuit", "Clair"]) expect(tile(name).className).toMatch(/(^|\s)cursor-pointer(\s|$)/);
  });

  it("thèmes groupés et titrés : 9 « Sombres » puis 4 « Clairs », selon leur schéma de couleurs", () => {
    render(<ThemePicker initialTheme="cyberlab" />);
    const dark = screen.getByRole("group", { name: "Sombres" });
    const light = screen.getByRole("group", { name: "Clairs" });
    expect(screen.getByRole("heading", { name: "Sombres" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Clairs" })).toBeInTheDocument();
    const names = (g: HTMLElement) => within(g).getAllByRole("radio").map((r) => r.getAttribute("value"));
    expect(names(dark)).toEqual(themes.filter((t) => t.colorScheme === "dark").map((t) => t.id));
    expect(names(light)).toEqual(themes.filter((t) => t.colorScheme === "light").map((t) => t.id));
    expect(names(dark)).toHaveLength(9);
    expect(names(light)).toEqual(["clair", "clair-contraste", "github-clair", "solarized-clair"]);
  });

  it("chaque aperçu est rendu avec les couleurs de son thème, avec une ligne de code colorée", () => {
    render(<ThemePicker initialTheme="cyberlab" />);
    const previews = [...document.querySelectorAll<HTMLElement>("[data-theme-preview]")];
    expect(previews.map((p) => p.getAttribute("data-theme"))).toEqual([
      "cyberlab",
      "noir",
      "minuit",
      "pitch-black",
      "one-dark",
      "dracula",
      "monokai",
      "tokyo-night",
      "nord",
      "clair",
      "clair-contraste",
      "github-clair",
      "solarized-clair",
    ]);
    for (const p of previews) {
      for (const nom of CODE_TOKEN_NAMES) expect(p.querySelector(`.text-${nom}`), `${p.dataset.theme} ${nom}`).not.toBeNull();
      expect(p.querySelector(".bg-sodium")).not.toBeNull();
      expect(p.closest("[aria-hidden='true']")).not.toBeNull();
    }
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

  it("au clavier : les flèches passent d'un groupe à l'autre (un seul groupe de boutons radio)", async () => {
    document.documentElement.dataset.theme = "nord";
    render(<ThemePicker initialTheme="nord" />);
    screen.getByRole("radio", { name: "Nord" }).focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: "Clair" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Clair" })).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    expect(screen.getByRole("radio", { name: "Nord" })).toBeChecked();
  });

  it("le message d'enregistrement est placé avant la liste des thèmes (visible dès le choix)", () => {
    render(<ThemePicker initialTheme="cyberlab" />);
    const status = screen.getByRole("status");
    const firstRadio = screen.getAllByRole("radio")[0];
    expect(status.compareDocumentPosition(firstRadio) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
