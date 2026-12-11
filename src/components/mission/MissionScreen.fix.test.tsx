import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunAction } from "@/engine/game/runActions";
import { getMission } from "@/missions";
import { MissionScreen } from "./MissionScreen";

// CodeMirror n'est pas utilisable dans jsdom : un champ de texte contrôlé le remplace.
vi.mock("@/components/atelier/CodeEditor", () => ({
  CodeEditor: ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => (
    <textarea aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const fetchMock = vi.fn();
const puts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT");
const lastSaved = () => JSON.parse((puts().at(-1)![1] as RequestInit).body as string).actions as RunAction[];

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(new Response("{}", { status: 200 })));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const cmd = (line: string): RunAction => ({ type: "cmd", line });
const SOLVED: RunAction[] = [
  "cat mission.txt",
  "nmap 10.10.0.10",
  "curl http://10.10.0.10/",
  'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
  "submit CYBERLAB{premier_contact_reussi}",
].map(cmd);
const INDEX = "/var/www/html/index.html";
const USERS = "/etc/webapp/users.conf";
const reference = getMission("initiation")!.correction!.reference;
const tabs = () => screen.getAllByRole("tab").map((t) => t.textContent);

describe("MissionScreen — phase de correction", () => {
  it("avant la capture : onglet Objectifs, pas de correction", () => {
    render(<MissionScreen missionId="initiation" initialActions={SOLVED.slice(0, 2)} />);
    expect(tabs()).toEqual(["Mission", "Terminal", "Code", "Objectifs"]);
    expect(screen.queryByRole("heading", { name: "Corriger la faille" })).toBeNull();
  });

  it("après la capture : « Objectifs » devient « Correction » ; objectifs rappelés, panneau de correction, débrief", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" initialActions={SOLVED} />);
    expect(tabs()).toEqual(["Mission", "Terminal", "Code", "Correction"]);
    expect(screen.getByRole("region", { name: "Objectifs" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Corriger la faille" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Indice" })).toBeNull();
    const debrief = screen.getByRole("region", { name: "Mission accomplie" });
    expect(within(debrief).getByText("Identifiants oubliés dans un commentaire HTML")).toBeInTheDocument();
    expect(within(debrief).getByText("Tu as trouvé tous les chemins vers le flag.")).toBeInTheDocument();

    // « Corriger la faille » du débrief : onglet Correction et focus sur le titre du panneau.
    await user.click(within(debrief).getByRole("button", { name: "Corriger la faille (+60 XP possibles)" }));
    expect(screen.getByRole("tab", { name: "Correction" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: "Corriger la faille" })).toHaveFocus();
  });

  it("mission sans phase de correction (parcours Bases Linux) : l'onglet reste « Objectifs », aucune faille à corriger", () => {
    // Le classement d'abord : avant lui, submit ne juge pas l'adresse (Ruling P7-R31).
    const solved = [
      "cat ticket.txt",
      `grep "Failed password" /var/log/auth.log | awk '{print $(NF-3)}' | sort | uniq -c | sort -rn > classement.txt`,
      "cat inventaire.txt",
      "submit 198.51.100.73",
    ].map(cmd);
    render(<MissionScreen missionId="linux-journaux" initialActions={solved} />);
    expect(tabs()).toEqual(["Mission", "Terminal", "Code", "Objectifs"]);
    expect(screen.getByRole("region", { name: "Mission accomplie" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Objectifs" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Corriger la faille" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Corriger la faille/ })).toBeNull();
    expect(screen.getByText("Mission accomplie ! Lis le débrief (onglet Mission).")).toBeInTheDocument();
    expect(screen.queryByText(/corrige la faille/)).toBeNull();
  });

  it("corriger puis vérifier : actions sauvegardées, « Faille corrigée », reprise à l'identique", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<MissionScreen missionId="initiation" initialActions={SOLVED} />);
    for (const r of reference) {
      await user.click(screen.getByRole("button", { name: new RegExp(r.path.replaceAll("/", "\\/")) }));
      fireEvent.change(screen.getByLabelText(`Fichier ${r.path}`), { target: { value: r.content } });
    }
    await user.click(screen.getByRole("button", { name: "Vérifier ma correction" }));
    expect(screen.getByText("Faille corrigée")).toBeInTheDocument();
    await waitFor(() => expect(lastSaved().slice(SOLVED.length).map((a) => a.type)).toEqual(["fix-edit", "fix-edit", "fix-check"]));
    const saved = lastSaved();
    expect(saved.filter((a) => a.type === "fix-edit").map((a) => (a as { path: string }).path)).toEqual([INDEX, USERS]);
    unmount();

    render(<MissionScreen missionId="initiation" initialActions={saved} />);
    expect(screen.getByText("Faille corrigée")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Mission accomplie" })).getByText("✓ Faille corrigée.")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "Correctif de référence" })[0]).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /users\.conf/ }));
    expect((screen.getByLabelText(`Fichier ${USERS}`) as HTMLTextAreaElement).value).toBe(reference[1].content);
  });

  it("fermeture de la page : le brouillon en cours est enregistré et envoyé en keepalive", async () => {
    render(<MissionScreen missionId="initiation" initialActions={SOLVED} />);
    fireEvent.change(screen.getByLabelText(`Fichier ${INDEX}`), { target: { value: reference[0].content } });
    expect(puts()).toHaveLength(0);
    window.dispatchEvent(new Event("pagehide"));
    expect(puts()).toHaveLength(1);
    const [, init] = puts()[0] as [string, RequestInit];
    expect(init.keepalive).toBe(true);
    expect(lastSaved().slice(SOLVED.length)).toEqual([{ type: "fix-edit", host: "10.10.0.10", path: INDEX, content: reference[0].content }]);
    // Déjà confié à une requête : pas de second envoi au beforeunload.
    const before = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(false);
    expect(puts()).toHaveLength(1);
  });

  it("fermeture pendant une sauvegarde en cours avec un brouillon : avertissement (beforeunload)", async () => {
    let release!: () => void;
    fetchMock.mockImplementationOnce(() => new Promise((r) => (release = () => r(new Response("{}", { status: 200 })))));
    render(<MissionScreen missionId="initiation" initialActions={SOLVED} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Vérifier ma correction" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    fireEvent.change(screen.getByLabelText(`Fichier ${INDEX}`), { target: { value: reference[0].content } });
    const before = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(true);
    // Le brouillon est journalisé : il part dès la fin de la requête en cours.
    release();
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(lastSaved().at(-1)).toMatchObject({ type: "fix-edit", path: INDEX });
  });
});
