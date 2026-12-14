import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import { makeFixMission } from "@/engine/testing/fixMission";
import { DebriefPanel } from "./DebriefPanel";

afterEach(cleanup);

/** Action principale de l'écran (variante rendue par `Button`). */
const primary = (el: HTMLElement) => el.getAttribute("data-variant") === "primary";

const base = makeFixMission();
const def: MissionDefinition = {
  ...base,
  debrief: "LA FAILLE\nUn fichier exposé.\n\nLES BONNES PRATIQUES\n- Ne rien exposer.",
  paths: [
    { id: "p1", label: "Lecture directe du fichier", category: "Fichier exposé", achieved: () => false },
    { id: "p2", label: "Mot de passe deviné sur /admin", category: "Force brute", achieved: () => false },
    { id: "p3", label: "Injection dans le formulaire", category: "Injection SQL", achieved: () => false },
  ],
};

describe("DebriefPanel", () => {
  it("chemins trouvés (titre) et restants (catégorie seulement)", () => {
    render(<DebriefPanel xp={0} def={def} pathsFound={["p1"]} fixed={false} showReference={false} onReplay={() => {}} />);
    expect(screen.getByRole("heading", { name: "Mission accomplie" })).toBeInTheDocument();
    expect(screen.getByText("Lecture directe du fichier")).toBeInTheDocument();
    expect(screen.getByText("Il reste 2 chemins : Force brute, Injection SQL")).toBeInTheDocument();
    expect(screen.queryByText(/Mot de passe deviné/)).toBeNull();
    expect(screen.queryByText(/Injection dans le formulaire/)).toBeNull();
    // Explication et bonnes pratiques (texte du débrief).
    expect(screen.getByText(/LES BONNES PRATIQUES/)).toBeInTheDocument();
  });

  it("un seul chemin restant : singulier ; tous trouvés : message", () => {
    const { rerender } = render(<DebriefPanel xp={0} def={def} pathsFound={["p1", "p3"]} fixed={false} showReference={false} onReplay={() => {}} />);
    expect(screen.getByText("Il reste 1 chemin : Force brute")).toBeInTheDocument();
    rerender(<DebriefPanel xp={0} def={def} pathsFound={["p1", "p2", "p3"]} fixed={false} showReference={false} onReplay={() => {}} />);
    expect(screen.getByText("Tu as trouvé tous les chemins vers le flag.")).toBeInTheDocument();
  });

  it("correctif de référence : un fichier vidé est présenté comme supprimé", () => {
    const withDeletion: MissionDefinition = {
      ...def,
      correction: { ...base.correction!, reference: [...base.correction!.reference, { host: "10.10.0.10", path: "/var/www/html/secret.txt", content: "" }] },
    };
    render(<DebriefPanel xp={0} def={withDeletion} pathsFound={[]} fixed showReference onReplay={() => {}} />);
    const fig = screen.getByText("/var/www/html/secret.txt").closest("figure")!;
    expect(fig).toHaveTextContent("Fichier supprimé du serveur.");
    expect(fig.querySelector("pre")).toBeNull();
  });

  it("correctif de référence : seulement après validation ou révélation", () => {
    const { rerender } = render(<DebriefPanel xp={0} def={def} pathsFound={[]} fixed={false} showReference={false} onReplay={() => {}} />);
    expect(screen.queryByRole("heading", { name: "Correctif de référence" })).toBeNull();
    expect(screen.queryByText(base.correction!.explanation)).toBeNull();
    rerender(<DebriefPanel xp={0} def={def} pathsFound={[]} fixed={false} showReference onReplay={() => {}} />);
    expect(screen.getByRole("heading", { name: "Correctif de référence" })).toBeInTheDocument();
    expect(screen.getByText(base.correction!.explanation)).toBeInTheDocument();
    expect(screen.getByText("/etc/site.conf", { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/deny \/secret\.txt/)).toBeInTheDocument();
  });

  it("correctif de référence : une seule copie sur grand écran (le panneau de correction, affiché à côté, le montre déjà)", () => {
    const section = () => screen.getByRole("heading", { name: "Correctif de référence" }).closest("section")!;
    const { rerender } = render(<DebriefPanel xp={0} def={def} pathsFound={[]} fixed showReference onOpenCorrection={() => {}} onReplay={() => {}} />);
    expect(section()).toHaveClass("lg:hidden");
    // Sans panneau de correction : le débrief est le seul à le montrer.
    rerender(<DebriefPanel xp={0} def={def} pathsFound={[]} fixed showReference onReplay={() => {}} />);
    expect(section()).not.toHaveClass("lg:hidden");
  });

  it("avant la correction : « Corriger la faille » ; après : « Faille corrigée » ; Rejouer", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onReplay = vi.fn();
    const { rerender } = render(<DebriefPanel xp={0} def={def} pathsFound={[]} fixed={false} showReference={false} onOpenCorrection={onOpen} onReplay={onReplay} />);
    await user.click(screen.getByRole("button", { name: "Corriger la faille" }));
    expect(onOpen).toHaveBeenCalledOnce();
    rerender(<DebriefPanel xp={0} def={def} pathsFound={[]} fixed showReference onOpenCorrection={onOpen} onReplay={onReplay} />);
    expect(screen.getByText("Faille corrigée", { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Rejouer" }));
    expect(onReplay).toHaveBeenCalledOnce();
  });

  it("XP gagnée de la mission", () => {
    render(<DebriefPanel def={def} xp={185} pathsFound={["p1"]} fixed={false} showReference={false} onReplay={() => {}} />);
    const term = screen.getByText("XP gagnée");
    expect(term.tagName).toBe("DT");
    expect(term.nextElementSibling).toHaveTextContent("185 XP");
  });

  it("flag capturé sans correction validée : encart « Corriger la faille (+N XP possibles) »", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const { rerender } = render(
      <DebriefPanel def={def} xp={100} fixXp={70} pathsFound={[]} fixed={false} showReference={false} onOpenCorrection={onOpen} onReplay={() => {}} />,
    );
    await user.click(screen.getByRole("button", { name: "Corriger la faille (+70 XP possibles)" }));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.getByText("Prochaine étape : corrige la faille que tu as exploitée.")).toBeInTheDocument();
    // Rien à gagner de plus (cas limite) : l'invitation reste, sans promesse d'XP.
    rerender(<DebriefPanel def={def} xp={100} fixXp={0} pathsFound={[]} fixed={false} showReference={false} onOpenCorrection={onOpen} onReplay={() => {}} />);
    expect(screen.getByRole("button", { name: "Corriger la faille" })).toBeInTheDocument();
    // Correction validée : plus d'XP promise.
    rerender(<DebriefPanel def={def} xp={170} fixXp={0} pathsFound={[]} fixed showReference onOpenCorrection={onOpen} onReplay={() => {}} />);
    expect(screen.queryByText(/XP possibles/)).toBeNull();
  });

  it("« Mission suivante » quand une autre mission reste à réussir : action principale une fois la faille corrigée", () => {
    const next = { id: "boulangerie", title: "La boulangerie en ligne" };
    const { rerender } = render(
      <DebriefPanel def={def} xp={100} fixXp={60} next={next} pathsFound={[]} fixed={false} showReference={false} onOpenCorrection={() => {}} onReplay={() => {}} />,
    );
    const link = screen.getByRole("link", { name: "Mission suivante : La boulangerie en ligne" });
    expect(link.getAttribute("href")).toBe("/missions/boulangerie");
    // Avant la correction, l'action principale est « Corriger la faille », pas la mission suivante.
    expect(primary(screen.getByRole("button", { name: /Corriger la faille/ }))).toBe(true);
    expect(primary(link)).toBe(false);
    rerender(<DebriefPanel def={def} xp={160} next={next} pathsFound={[]} fixed showReference onOpenCorrection={() => {}} onReplay={() => {}} />);
    // Une fois corrigée : en haut du débrief, à côté de « Faille corrigée » (une seule fois).
    const top = screen.getByText("✓ Faille corrigée.").parentElement!;
    expect(primary(within(top).getByRole("link", { name: /Mission suivante/ }))).toBe(true);
    expect(screen.getAllByRole("link", { name: /Mission suivante/ })).toHaveLength(1);
    expect(primary(screen.getByRole("button", { name: "Rejouer" }))).toBe(false);
    // Mission sans phase de correction : en bas, action principale.
    rerender(<DebriefPanel def={def} xp={160} next={next} pathsFound={[]} fixed={false} showReference={false} onReplay={() => {}} />);
    expect(primary(screen.getByRole("link", { name: /Mission suivante/ }))).toBe(true);
    // Toutes les missions réussies : pas de bouton.
    rerender(<DebriefPanel def={def} xp={160} next={null} pathsFound={[]} fixed showReference onOpenCorrection={() => {}} onReplay={() => {}} />);
    expect(screen.queryByRole("link", { name: /Mission suivante/ })).toBeNull();
  });

  it("correction déjà validée lors d'une partie précédente : la revoir ou l'améliorer", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const next = { id: "boulangerie", title: "La boulangerie en ligne" };
    const { rerender } = render(
      <DebriefPanel def={def} xp={160} fixXp={0} fixedBefore next={next} pathsFound={[]} fixed={false} showReference={false} onOpenCorrection={onOpen} onReplay={() => {}} />,
    );
    expect(screen.getByText("Ta correction est déjà validée. Tu peux la revoir ou l'améliorer.")).toBeInTheDocument();
    expect(screen.queryByText(/Prochaine étape/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Revoir ma correction" }));
    expect(onOpen).toHaveBeenCalledOnce();
    // Rien d'obligatoire à faire : la mission suivante redevient l'action principale.
    expect(primary(screen.getByRole("link", { name: /Mission suivante/ }))).toBe(true);
    expect(primary(screen.getByRole("button", { name: "Revoir ma correction" }))).toBe(false);
    // Des renforcements restent à gagner : l'XP possible est annoncée.
    rerender(
      <DebriefPanel def={def} xp={160} fixXp={20} fixedBefore next={next} pathsFound={[]} fixed={false} showReference={false} onOpenCorrection={onOpen} onReplay={() => {}} />,
    );
    expect(screen.getByRole("button", { name: "Revoir ma correction (+20 XP possibles)" })).toBeInTheDocument();
  });
});
