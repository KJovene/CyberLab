import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildTree, FileTree } from "./FileTree";
import type { LibraryFile } from "./useLibrary";

afterEach(cleanup);

const FILES: LibraryFile[] = [
  { path: "algos/tri.py", language: "python" },
  { path: "algos/vieux/a.js", language: "js" },
  { path: "exemples/bonjour.py", language: "python" },
  { path: "main.js", language: "js" },
];

function setup(props: Partial<Parameters<typeof FileTree>[0]> = {}) {
  const handlers = {
    onOpen: vi.fn(),
    onCreate: vi.fn(async () => null as string | null),
    onCancelCreate: vi.fn(),
    onRename: vi.fn(async () => null as string | null),
    onDelete: vi.fn(async () => null as string | null),
  };
  const user = userEvent.setup();
  render(<FileTree files={FILES} current="algos/tri.py" creating={false} {...handlers} {...props} />);
  return { user, ...handlers };
}

describe("buildTree", () => {
  it("regroupe par dossier, dossiers d'abord puis fichiers, par ordre alphabétique", () => {
    const tree = buildTree(FILES);
    expect(tree.map((n) => n.name)).toEqual(["algos", "exemples", "main.js"]);
    const algos = tree[0];
    expect(algos.kind === "folder" && algos.children.map((n) => n.name)).toEqual(["vieux", "tri.py"]);
  });
});

describe("FileTree", () => {
  it("étiquette chaque fichier selon son langage : Python, JS, Bash", () => {
    setup({
      files: [
        { path: "a.py", language: "python" },
        { path: "b.js", language: "js" },
        { path: "c.sh", language: "bash" },
      ],
      current: "a.py",
    });
    const label = (name: string) => within(screen.getByRole("button", { name: new RegExp(`^${name}`) })).getByText(/^(Python|JS|Bash)$/).textContent;
    expect(label("a.py")).toBe("Python");
    expect(label("b.js")).toBe("JS");
    expect(label("c.sh")).toBe("Bash");
  });

  it("affiche dossiers et fichiers ; le fichier ouvert est marqué", () => {
    setup();
    const nav = screen.getByRole("navigation", { name: "Fichiers" });
    expect(within(nav).getByRole("button", { name: "algos", expanded: true })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "algos/tri.py" })).toHaveAttribute("aria-current", "true");
    expect(within(nav).getByRole("button", { name: "main.js" })).not.toHaveAttribute("aria-current");
  });

  it("ouvre un fichier au clic", async () => {
    const { user, onOpen } = setup();
    await user.click(screen.getByRole("button", { name: "exemples/bonjour.py" }));
    expect(onOpen).toHaveBeenCalledWith("exemples/bonjour.py");
  });

  it("replie et déplie un dossier", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "algos" }));
    expect(screen.getByRole("button", { name: "algos", expanded: false })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "algos/tri.py" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "algos" }));
    expect(screen.getByRole("button", { name: "algos/tri.py" })).toBeInTheDocument();
  });

  it("création : champ en ligne, validation, erreur du serveur, Échap annule", async () => {
    const onCreate = vi.fn(async (path: string) => (path === "deja.py" ? "Un fichier porte déjà ce nom." : null));
    const { user, onCancelCreate } = setup({ creating: true, onCreate });
    const field = screen.getByLabelText("Nom du nouveau fichier");
    expect(field).toHaveFocus();
    expect(field).toHaveClass("text-base"); // 16 px : pas de zoom iOS

    await user.type(field, "../x.py{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Nom invalide");
    expect(onCreate).not.toHaveBeenCalled();

    await user.clear(field);
    await user.type(field, "deja.py{Enter}");
    expect(onCreate).toHaveBeenCalledWith("deja.py");
    expect(await screen.findByRole("alert")).toHaveTextContent("Un fichier porte déjà ce nom.");

    await user.keyboard("{Escape}");
    expect(onCancelCreate).toHaveBeenCalled();
  });

  it("renomme le fichier ouvert dans un champ en ligne", async () => {
    const { user, onRename } = setup();
    await user.click(screen.getByRole("button", { name: "Renommer algos/tri.py" }));
    const field = screen.getByLabelText("Nouveau nom de algos/tri.py");
    expect(field).toHaveValue("algos/tri.py");
    await user.clear(field);
    await user.type(field, "algos/tri_bulles.py{Enter}");
    expect(onRename).toHaveBeenCalledWith("algos/tri.py", "algos/tri_bulles.py");
  });

  it("supprime après une confirmation en deux temps", async () => {
    const { user, onDelete } = setup();
    await user.click(screen.getByRole("button", { name: "Supprimer algos/tri.py" }));
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Oui, supprimer" }));
    expect(onDelete).toHaveBeenCalledWith("algos/tri.py");
  });

  it("bibliothèque vide : invitation à créer un fichier", () => {
    setup({ files: [], current: null });
    expect(screen.getByText(/Aucun fichier/)).toBeInTheDocument();
  });

  it("signale les fichiers non enregistrés (texte visible et nom accessible)", () => {
    setup({ unsaved: ["main.js"] });
    const row = screen.getByRole("button", { name: "main.js, non enregistré" });
    expect(row).toHaveTextContent("non enregistré");
    expect(screen.getByRole("button", { name: "algos/tri.py" })).not.toHaveTextContent("non enregistré");
  });

  it("brouillon refusé : le message du serveur est dans la bulle et le nom accessible", () => {
    setup({ unsaved: ["main.js", "exemples/bonjour.py"], unsavedErrors: { "main.js": "Ce fichier a été modifié ailleurs." } });
    const row = screen.getByRole("button", { name: "main.js, non enregistré : Ce fichier a été modifié ailleurs." });
    expect(row).toHaveAttribute("title", "Ce fichier a été modifié ailleurs.");
    expect(screen.getByRole("button", { name: "exemples/bonjour.py, non enregistré" })).not.toHaveAttribute("title");
  });
});
