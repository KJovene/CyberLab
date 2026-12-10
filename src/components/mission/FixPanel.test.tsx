import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIX_REFUSED } from "@/engine/game/fix";
import { MissionRun } from "@/engine/game/missionRun";
import type { RunAction } from "@/engine/game/runActions";
import { FIX_SECRET, FIX_TARGET, GOOD_FIX, INDEX, makeFixMission, REFERENCE_FIX, SITE_CONF } from "@/engine/testing/fixMission";
import { SAVE_DELAY_MS } from "@/components/atelier/useLibrary";
import { FixPanel } from "./FixPanel";
import { useFixEditor } from "./useFixEditor";

/** Date de début des parties de test (horloge simulée). */
const AT = { startedAt: new Date("2026-12-08T13:32:00Z") };

// CodeMirror n'est pas utilisable dans jsdom : un champ de texte contrôlé le remplace.
vi.mock("@/components/atelier/CodeEditor", () => ({
  CodeEditor: ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => (
    <textarea aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const def = makeFixMission();
const CAPTURE: RunAction[] = [{ type: "cmd", line: "curl http://10.10.0.10/secret.txt" }, { type: "cmd", line: `submit ${FIX_SECRET}` }];
const captured = (extra: RunAction[] = []) => MissionRun.restore(def, [...CAPTURE, ...extra], AT);
const fixActions = (run: MissionRun) => run.actions().filter((a) => a.type.startsWith("fix-"));

function Harness({ run }: { run: MissionRun }) {
  const editor = useFixEditor(run);
  const [, setVersion] = useState(0);
  useEffect(() => run.subscribe(() => setVersion((v) => v + 1)), [run]);
  return <FixPanel def={def} run={run} editor={editor} />;
}

const editorOf = (path: string) => screen.getByLabelText(`Fichier ${path}`) as HTMLTextAreaElement;
const type = (path: string, content: string) => fireEvent.change(editorOf(path), { target: { value: content } });

describe("FixPanel", () => {
  it("explique la phase, liste les fichiers corrigeables et ouvre le premier", () => {
    render(<Harness run={captured()} />);
    expect(screen.getByRole("heading", { name: "Corriger la faille" })).toBeInTheDocument();
    expect(screen.getByText(/rejoue chaque attaque connue/)).toBeInTheDocument();
    const files = within(screen.getByRole("group", { name: "Fichiers à corriger" })).getAllByRole("button");
    expect(files.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Configuration du site"),
      expect.stringContaining("Page d'accueil"),
    ]);
    expect(files[0]).toHaveAttribute("aria-pressed", "true");
    expect(editorOf(SITE_CONF).value).toBe("# Configuration du site\n");
  });

  it("barre de symboles selon le langage du fichier ouvert", async () => {
    const user = userEvent.setup();
    render(<Harness run={captured()} />);
    const symbols = () => within(screen.getByRole("toolbar", { name: "Symboles de code" })).getAllByRole("button").map((b) => b.textContent);
    expect(symbols()).toEqual(["Tab", ":", "=", "#", "/", "<", ">", "-", "!"]);
    await user.click(screen.getByRole("button", { name: /Page d'accueil/ }));
    expect(symbols()).toEqual(["Tab", "<", ">", "/", "=", '"', "!"]);
  });

  it("change de fichier ; les modifications de chaque fichier sont gardées", async () => {
    const user = userEvent.setup();
    render(<Harness run={captured()} />);
    type(SITE_CONF, GOOD_FIX);
    await user.click(screen.getByRole("button", { name: /Page d'accueil/ }));
    expect(editorOf(INDEX).value).toBe("<h1>Bienvenue</h1>\n");
    await user.click(screen.getByRole("button", { name: /Configuration du site/ }));
    expect(editorOf(SITE_CONF).value).toBe(GOOD_FIX);
    expect(screen.getByRole("button", { name: /Configuration du site/ })).toHaveTextContent("modifié");
  });

  it("sauvegarde différée : une seule action fix-edit après la pause de frappe", () => {
    vi.useFakeTimers();
    const run = captured();
    render(<Harness run={run} />);
    type(SITE_CONF, "d");
    type(SITE_CONF, "deny");
    type(SITE_CONF, GOOD_FIX);
    expect(fixActions(run)).toEqual([]);
    act(() => vi.advanceTimersByTime(SAVE_DELAY_MS));
    expect(fixActions(run)).toEqual([{ type: "fix-edit", host: FIX_TARGET, path: SITE_CONF, content: GOOD_FIX }]);
  });

  it("« Vérifier ma correction » enregistre d'abord la modification, puis affiche le rapport ; validée : « Faille corrigée » et XP", async () => {
    const user = userEvent.setup();
    const run = captured();
    render(<Harness run={run} />);
    await user.click(screen.getByRole("button", { name: "Vérifier ma correction" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Correction refusée");
    expect(screen.getByText("Lire /secret.txt", { exact: false }).closest("li")).toHaveTextContent("l'attaque passe encore (Fichier exposé)");
    expect(screen.queryByText("Faille corrigée")).toBeNull();

    type(SITE_CONF, REFERENCE_FIX);
    await user.click(screen.getByRole("button", { name: "Vérifier ma correction" }));
    expect(fixActions(run)).toEqual([
      { type: "fix-check" },
      { type: "fix-edit", host: FIX_TARGET, path: SITE_CONF, content: REFERENCE_FIX },
      { type: "fix-check" },
    ]);
    expect(screen.getByRole("status")).toHaveTextContent("Correction validée");
    expect(screen.getByText("Faille corrigée")).toBeInTheDocument();
    // Base 100 : 50 XP de correction + 10 XP de renforcement.
    expect(screen.getByText(/\+60 XP/)).toBeInTheDocument();
    // Après validation : le correctif de référence est consultable sans pénalité.
    expect(screen.queryByRole("button", { name: "Voir le correctif de référence" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Correctif de référence" })).toBeInTheDocument();
  });

  it("« Voir le correctif de référence » : confirmation en deux temps avec l'avertissement", async () => {
    const user = userEvent.setup();
    const run = captured();
    render(<Harness run={run} />);
    await user.click(screen.getByRole("button", { name: "Voir le correctif de référence" }));
    expect(screen.getByText(/Le bonus de correction sera divisé par deux/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(fixActions(run)).toEqual([]);
    expect(screen.queryByRole("heading", { name: "Correctif de référence" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Voir le correctif de référence" }));
    await user.click(screen.getByRole("button", { name: "Oui, l'afficher" }));
    expect(fixActions(run)).toEqual([{ type: "fix-reveal" }]);
    expect(screen.getByRole("heading", { name: "Correctif de référence" })).toBeInTheDocument();
    expect(screen.getByText(/header X-Frame-Options: DENY/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Voir le correctif de référence" })).toBeNull();

    type(SITE_CONF, GOOD_FIX);
    await user.click(screen.getByRole("button", { name: "Vérifier ma correction" }));
    // Référence vue avant la validation : 25 XP au lieu de 50.
    expect(screen.getByText(/\+25 XP/)).toBeInTheDocument();
    expect(screen.getByText(/divisé par deux/)).toBeInTheDocument();
  });

  it("reprise : modifications et dernier rapport restaurés", () => {
    const run = captured([{ type: "fix-edit", host: FIX_TARGET, path: SITE_CONF, content: GOOD_FIX }, { type: "fix-check" }]);
    render(<Harness run={run} />);
    expect(editorOf(SITE_CONF).value).toBe(GOOD_FIX);
    expect(screen.getByText("Faille corrigée")).toBeInTheDocument();
    expect(screen.getByText("Lire /secret.txt", { exact: false }).closest("li")).toHaveAttribute("data-passed", "true");
  });

  it("pendant un script : vérification refusée avec le message, rien de journalisé", async () => {
    const user = userEvent.setup();
    const run = captured();
    render(<Harness run={run} />);
    type(SITE_CONF, GOOD_FIX);
    act(() => run.beginScript("python", "a.py"));
    await user.click(screen.getByRole("button", { name: "Vérifier ma correction" }));
    expect(screen.getAllByRole("alert").map((a) => a.textContent).join(" ")).toContain(FIX_REFUSED.scriptRunning);
    expect(fixActions(run)).toEqual([]);
    act(() => run.endScript({ stdout: "", stderr: "", exitCode: 0 }));
    await user.click(screen.getByRole("button", { name: "Vérifier ma correction" }));
    expect(fixActions(run)).toEqual([{ type: "fix-edit", host: FIX_TARGET, path: SITE_CONF, content: GOOD_FIX }, { type: "fix-check" }]);
  });

  it("« Oui, l'afficher » pendant un script : le refus est affiché, rien n'est révélé", async () => {
    const user = userEvent.setup();
    const run = captured();
    render(<Harness run={run} />);
    act(() => run.beginScript("python", "a.py"));
    await user.click(screen.getByRole("button", { name: "Voir le correctif de référence" }));
    await user.click(screen.getByRole("button", { name: "Oui, l'afficher" }));
    expect(screen.getByRole("alert")).toHaveTextContent(FIX_REFUSED.scriptRunning);
    expect(screen.queryByRole("heading", { name: "Correctif de référence" })).toBeNull();
    expect(fixActions(run)).toEqual([]);
  });

  it("boutons d'au moins 44 px (min-h-11)", () => {
    render(<Harness run={captured()} />);
    for (const name of ["Vérifier ma correction", "Voir le correctif de référence", /Configuration du site/]) {
      expect(screen.getByRole("button", { name })).toHaveClass("min-h-11");
    }
  });
});

describe("useFixEditor", () => {
  it("au démontage, la modification en attente est enregistrée", () => {
    const run = captured();
    const { result, unmount } = renderHook(() => useFixEditor(run));
    const file = run.fixFiles()[0];
    act(() => result.current.edit(file, GOOD_FIX));
    expect(result.current.contentOf(file)).toBe(GOOD_FIX);
    expect(fixActions(run)).toEqual([]);
    unmount();
    expect(fixActions(run)).toEqual([{ type: "fix-edit", host: FIX_TARGET, path: SITE_CONF, content: GOOD_FIX }]);
  });

  it("enregistrement refusé pendant un script : message, puis enregistré à la fin du script", () => {
    vi.useFakeTimers();
    const run = captured();
    const { result } = renderHook(() => useFixEditor(run));
    act(() => run.beginScript("python", "a.py"));
    act(() => result.current.edit(run.fixFiles()[0], GOOD_FIX));
    act(() => vi.advanceTimersByTime(SAVE_DELAY_MS));
    expect(result.current.error).toBe(FIX_REFUSED.scriptRunning);
    expect(fixActions(run)).toEqual([]);
    act(() => run.endScript({ stdout: "", stderr: "", exitCode: 0 }));
    expect(fixActions(run)).toEqual([{ type: "fix-edit", host: FIX_TARGET, path: SITE_CONF, content: GOOD_FIX }]);
    expect(result.current.error).toBeNull();
  });

  it("un brouillon refusé n'empêche pas les autres fichiers d'être enregistrés (premier refus signalé)", () => {
    const run = captured();
    const { result } = renderHook(() => useFixEditor(run));
    const [conf, index] = run.fixFiles();
    act(() => result.current.edit(conf, "x".repeat(100_001)));
    act(() => result.current.edit(index, "<h1>Bienvenue chez nous</h1>\n"));
    act(() => {
      result.current.check();
    });
    expect(result.current.error).toBe(FIX_REFUSED.tooLarge);
    expect(fixActions(run)).toEqual([{ type: "fix-edit", host: FIX_TARGET, path: INDEX, content: "<h1>Bienvenue chez nous</h1>\n" }]);
  });

  it("flushForExit : enregistre les brouillons et dit s'il y en avait", () => {
    const run = captured();
    const { result } = renderHook(() => useFixEditor(run));
    let had!: boolean;
    act(() => {
      had = result.current.flushForExit();
    });
    expect(had).toBe(false);
    act(() => result.current.edit(run.fixFiles()[0], GOOD_FIX));
    act(() => {
      had = result.current.flushForExit();
    });
    expect(had).toBe(true);
    expect(fixActions(run)).toEqual([{ type: "fix-edit", host: FIX_TARGET, path: SITE_CONF, content: GOOD_FIX }]);
  });

  it("modification refusée (trop gros) : message, la vérification n'a pas lieu", () => {
    const run = captured();
    const { result } = renderHook(() => useFixEditor(run));
    const file = run.fixFiles()[0];
    act(() => result.current.edit(file, "x".repeat(100_001)));
    let report!: ReturnType<typeof result.current.check>;
    act(() => {
      report = result.current.check();
    });
    expect(report.refused).toBe(FIX_REFUSED.tooLarge);
    expect(result.current.error).toBe(FIX_REFUSED.tooLarge);
    expect(fixActions(run)).toEqual([]);
  });
});
