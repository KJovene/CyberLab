import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MissionRun } from "@/engine/game/missionRun";
import { getMission } from "@/missions";
import { MAX_CHIPS, Terminal, TerminalView } from "./Terminal";
import {
  LINE_TRUNCATED,
  MAX_LINE_CHARS,
  MAX_TERMINAL_CHARS,
  MAX_TERMINAL_LINES,
  useTerminal,
  type TerminalApi,
  type TerminalOptions,
} from "./useTerminal";

/** Date de début des parties de test (horloge simulée). */
const AT = { startedAt: new Date("2026-12-08T13:32:00Z") };

function setup() {
  const def = getMission("initiation")!;
  const run = new MissionRun(def, { clock: () => new Date("2026-12-08T13:32:00Z") });
  const user = userEvent.setup();
  render(<Terminal run={run} />);
  const input = screen.getByLabelText("Commande") as HTMLInputElement;
  return { user, input, run };
}

afterEach(cleanup);

describe("Terminal", () => {
  it("exécute une commande et vide le champ", async () => {
    const { user, input } = setup();
    await user.type(input, "whoami{Enter}");
    expect(screen.getByRole("log")).toHaveTextContent("recrue");
    expect(input).toHaveValue("");
  });

  it("navigue dans l'historique", async () => {
    const { user, input } = setup();
    await user.type(input, "whoami{Enter}");
    await user.type(input, "pwd{Enter}");
    await user.keyboard("{ArrowUp}");
    expect(input).toHaveValue("pwd");
    await user.keyboard("{ArrowUp}");
    expect(input).toHaveValue("whoami");
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveValue("pwd");
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveValue("");
  });

  it("complète avec Tab", async () => {
    const { user, input } = setup();
    await user.type(input, "nm{Tab}");
    expect(input).toHaveValue("nmap ");
  });

  it("clear vide l'affichage", async () => {
    const { user, input } = setup();
    await user.type(input, "whoami{Enter}");
    await user.type(input, "clear{Enter}");
    expect(screen.getByRole("log")).toBeEmptyDOMElement();
  });

  it("clear; commande : l'écran est vidé, puis la suite s'affiche (aussi après rechargement)", async () => {
    const { user, input, run } = setup();
    await user.type(input, "whoami{Enter}");
    await user.type(input, "clear; pwd{Enter}");
    expect(screen.getByRole("log").textContent).toBe("/home/recrue");
    cleanup();
    render(<Terminal run={run} />);
    expect(screen.getByRole("log").textContent).toBe("/home/recrue");
  });

  it("erreurs et sorties d'une liste dans l'ordre d'exécution", async () => {
    const { user, input } = setup();
    await user.type(input, "cat absent; whoami{Enter}");
    const log = screen.getByRole("log").textContent ?? "";
    expect(log.indexOf("No such file")).toBeGreaterThan(-1);
    expect(log.indexOf("No such file")).toBeLessThan(log.lastIndexOf("recrue"));
  });

  it("Ctrl+C affiche ^C et abandonne la ligne", async () => {
    const { user, input } = setup();
    await user.type(input, "ls");
    await user.keyboard("{Control>}c{/Control}");
    expect(screen.getByRole("log")).toHaveTextContent("ls^C");
    expect(input).toHaveValue("");
  });

  it("affiche des puces cliquables quand il y a plusieurs suggestions", async () => {
    const { user, input } = setup();
    await user.type(input, "c{Tab}");
    const chip = screen.getByRole("button", { name: "cat" });
    await user.click(chip);
    expect(input).toHaveValue("cat ");
    expect(input).toHaveFocus();
  });

  it("la KeyBar insère au curseur et garde le focus", async () => {
    const { input } = setup();
    const user = userEvent.setup();
    await user.type(input, "cat a  grep b");
    input.setSelectionRange(6, 6);
    await user.pointer({ keys: "[MouseLeft>]", target: screen.getByRole("button", { name: "Barre verticale (pipe)" }) });
    expect(input).toHaveValue("cat a | grep b");
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(7);
  });

  it("a les attributs mobiles", () => {
    const { input } = setup();
    expect(input).toHaveAttribute("autocapitalize", "off");
    expect(input).toHaveAttribute("spellcheck", "false");
    expect(input).toHaveAttribute("autocorrect", "off");
  });

  it("réinitialise l'affichage quand la MissionRun change", async () => {
    const def = getMission("initiation")!;
    const mk = () => new MissionRun(def, { clock: () => new Date("2026-12-08T13:32:00Z") });
    const user = userEvent.setup();
    const { rerender } = render(<Terminal run={mk()} />);
    await user.type(screen.getByLabelText("Commande"), "whoami{Enter}");
    expect(screen.getByRole("log")).toHaveTextContent("recrue");
    rerender(<Terminal run={mk()} />);
    expect(screen.getByRole("log")).toBeEmptyDOMElement();
  });

  it("Ctrl+C avec une sélection laisse la copie native (pas de ^C)", async () => {
    const { user, input } = setup();
    await user.type(input, "ls -la");
    input.setSelectionRange(0, 2);
    await user.keyboard("{Control>}c{/Control}");
    expect(screen.getByRole("log")).not.toHaveTextContent("^C");
    expect(input).toHaveValue("ls -la");
  });

  it("Entrée pendant une composition IME n'envoie pas la commande", () => {
    const { input } = setup();
    fireEvent.change(input, { target: { value: "whoami" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(input).toHaveValue("whoami");
    expect(screen.getByRole("log")).toBeEmptyDOMElement();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("");
    expect(screen.getByRole("log")).toHaveTextContent("recrue");
  });

  it("le champ affiche « Envoyer » comme touche Entrée mobile", () => {
    expect(setup().input).toHaveAttribute("enterkeyhint", "send");
  });

  it("une puce d'hôte ne laisse pas d'espace final, comme Tab", async () => {
    const { user, input, run } = setup();
    run.events.emit({ type: "host_discovered", host: "10.10.0.2" });
    run.events.emit({ type: "host_discovered", host: "10.10.0.10" });
    await user.type(input, "curl 10.10.0.{Tab}");
    await user.click(screen.getByRole("button", { name: "10.10.0.10" }));
    expect(input).toHaveValue("curl 10.10.0.10");
  });

  it("une erreur inattendue du moteur s'affiche au lieu de casser le terminal", async () => {
    const { user, input, run } = setup();
    vi.spyOn(run, "execute").mockImplementation(() => {
      throw new Error("boom");
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await user.type(input, "ls{Enter}");
    expect(screen.getByRole("log")).toHaveTextContent("erreur interne du simulateur (CyberLab)");
    expect(input).toHaveValue("");
    spy.mockRestore();
  });

  it("ne garde que les 2 000 dernières lignes", async () => {
    const { user, input, run } = setup();
    vi.spyOn(run, "execute").mockImplementation(() => ({
      stdout: Array.from({ length: 2100 }, (_, i) => `ligne ${i + 1}`).join("\n") + "\n",
      stderr: "",
      exitCode: 0,
      clear: false,
    }));
    await user.type(input, "ls{Enter}");
    const log = screen.getByRole("log");
    // 1 ligne de prompt + 2100 lignes de sortie = 2101 ; les 2000 dernières sont conservées.
    expect(log.children).toHaveLength(MAX_TERMINAL_LINES);
    expect(log.children[0]).toHaveTextContent("ligne 101");
    expect(log.children[MAX_TERMINAL_LINES - 1]).toHaveTextContent("ligne 2100");
  });

  it("garde le journal collé en bas quand sa taille change (suggestions)", async () => {
    let trigger: () => void = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          trigger = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const { user, input } = setup();
      await user.type(input, "ls{Enter}");
      const log = screen.getByRole("log");
      Object.defineProperty(log, "scrollHeight", { configurable: true, value: 500 });
      log.scrollTop = 0;
      trigger();
      expect(log.scrollTop).toBe(500);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("l'événement scroll d'un recollage, reçu après un nouveau rétrécissement, ne décolle pas le journal", async () => {
    let trigger: () => void = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          trigger = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const { user, input } = setup();
      await user.type(input, "ls{Enter}");
      const log = screen.getByRole("log");
      // Défilement borné comme dans un navigateur : 0 ≤ scrollTop ≤ scrollHeight − clientHeight.
      let top = 0;
      let height = 302;
      Object.defineProperty(log, "scrollHeight", { configurable: true, value: 884 });
      Object.defineProperty(log, "clientHeight", { configurable: true, get: () => height });
      Object.defineProperty(log, "scrollTop", {
        configurable: true,
        get: () => top,
        set: (v: number) => {
          top = Math.max(0, Math.min(v, 884 - height));
        },
      });
      trigger();
      expect(top).toBe(582);
      // Les suggestions finissent d'apparaître avant que l'événement scroll du recollage soit livré.
      height = 249;
      fireEvent.scroll(log);
      trigger();
      expect(top).toBe(635);
      // Le joueur remonte lui-même : le journal ne le ramène plus en bas.
      top = 100;
      fireEvent.scroll(log);
      height = 302;
      trigger();
      expect(top).toBe(100);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("la KeyBar est affichée sur écran tactile et ignore les pointeurs secondaires", () => {
    const { input } = setup();
    expect(screen.getByRole("toolbar")).toHaveClass("coarse:flex");
    const pipe = screen.getByRole("button", { name: "Barre verticale (pipe)" });
    fireEvent.pointerDown(pipe, { isPrimary: false, button: 0, pointerId: 2 });
    expect(input).toHaveValue("");
    fireEvent.pointerDown(pipe, { isPrimary: true, button: 0, pointerId: 1 });
    expect(input).toHaveValue("|");
  });

  it("au plus MAX_CHIPS puces, puis « et N autres… » (dossier de milliers de fichiers)", async () => {
    const { user, input, run } = setup();
    run.session.execute("mkdir gros; cd gros");
    for (let k = 0; k < 120; k++) run.session.currentHost.vfs.write(`/home/recrue/gros/f${String(k).padStart(3, "0")}`, "");
    await user.type(input, "cat f{Tab}");
    const group = screen.getByRole("group", { name: "Suggestions" });
    expect(group.querySelectorAll("button")).toHaveLength(MAX_CHIPS);
    expect(group).toHaveTextContent(`et ${120 - MAX_CHIPS} autres… tape quelques lettres de plus`);
    await user.click(screen.getByRole("button", { name: "f000" }));
    expect(input).toHaveValue("cat f000 ");
  });

  it("regroupe les suggestions dans un groupe étiqueté", async () => {
    const { user, input } = setup();
    await user.type(input, "c{Tab}");
    expect(screen.getByRole("group", { name: "Suggestions" })).toBeInTheDocument();
  });

  it("l'invite est un élément distinct, en Sodium", async () => {
    const { user, input } = setup();
    await user.type(input, "whoami{Enter}");
    const p = screen.getByRole("log").querySelector(".text-sodium");
    expect(p).not.toBeNull();
    expect(p).not.toHaveTextContent("whoami");
  });
});

describe("Terminal piloté par l'interface (scripts de mission)", () => {
  function Harness({ run, options, api }: { run: MissionRun; options: TerminalOptions; api: { current: TerminalApi | null } }) {
    const t = useTerminal(run, options);
    api.current = t;
    return <TerminalView t={t} busyLabel="Script en cours — Ctrl+C pour l'arrêter" />;
  }

  function mount(options: TerminalOptions = {}) {
    const run = new MissionRun(getMission("initiation")!, { clock: () => new Date("2026-12-08T13:32:00Z") });
    const api: { current: TerminalApi | null } = { current: null };
    const user = userEvent.setup();
    const view = render(<Harness run={run} options={options} api={api} />);
    const input = screen.getByLabelText("Commande") as HTMLInputElement;
    const rerender = (next: TerminalOptions) => view.rerender(<Harness run={run} options={next} api={api} />);
    return { run, api, user, input, rerender };
  }

  const texts = () => [...screen.getByRole("log").children].map((c) => c.textContent);

  it("write() affiche une sortie qui arrive par morceaux, lignes coupées comprises", () => {
    const { api } = mount();
    act(() => {
      api.current!.write("stdout", "Sta");
      api.current!.write("stdout", "tut : 200\n<!DOC");
      api.current!.write("stderr", "attention\n");
      api.current!.write("stdout", "TYPE html>\n");
    });
    expect(texts()).toEqual(["Statut : 200", "<!DOC", "attention", "TYPE html>"]);
  });

  it("write() borne une ligne sans fin (print sans retour à la ligne) et le total affiché", () => {
    const { api } = mount();
    act(() => {
      for (let i = 0; i < 25; i++) api.current!.write("stdout", "x".repeat(1000));
    });
    expect(texts()).toEqual(["x".repeat(MAX_LINE_CHARS) + LINE_TRUNCATED]);
    // La suite de la ligne coupée est ignorée jusqu'au retour à la ligne ; la ligne suivante s'affiche.
    act(() => api.current!.write("stdout", "encore\nfin\n"));
    expect(texts()).toEqual(["x".repeat(MAX_LINE_CHARS) + LINE_TRUNCATED, "fin"]);

    // Un très gros morceau d'un coup est coupé aussi.
    act(() => api.current!.write("stderr", "y".repeat(50_000) + "\n"));
    expect(texts().at(-1)).toBe("y".repeat(MAX_LINE_CHARS) + LINE_TRUNCATED);

    // Total : les lignes les plus anciennes partent, la dernière reste.
    act(() => {
      for (let i = 0; i < 40; i++) api.current!.write("stdout", `${i} ${"z".repeat(9_000)}\n`);
    });
    const shown = texts();
    expect(shown.join("").length).toBeLessThanOrEqual(MAX_TERMINAL_CHARS);
    expect(shown.at(-1)).toBe(`39 ${"z".repeat(9_000)}`);
    expect(shown.some((t) => t?.startsWith("x"))).toBe(false);
  });

  it("echo() affiche une ligne d'invite (script lancé depuis l'onglet Code)", () => {
    const { api } = mount();
    act(() => api.current!.echo("node exemples/requete_http.js"));
    expect(texts()).toEqual(["recrue@kali:~$ node exemples/requete_http.js"]);
  });

  it("une ligne interceptée est affichée et mise dans l'historique, sans passer par le moteur", async () => {
    const handled: string[] = [];
    const { user, input, run } = mount({
      intercept: (line) => (line.startsWith("node ") ? () => handled.push(line) : null),
    });
    await user.type(input, "node a.js{Enter}");
    expect(handled).toEqual(["node a.js"]);
    expect(texts()).toEqual(["recrue@kali:~$ node a.js"]);
    expect(run.actions()).toEqual([]);
    await user.keyboard("{ArrowUp}");
    expect(input).toHaveValue("node a.js");
    await user.clear(input);
    await user.type(input, "whoami{Enter}");
    expect(run.actions()).toEqual([{ type: "cmd", line: "whoami" }]);
  });

  it("!! qui redonne une ligne interceptée : même chemin, ligne développée affichée", async () => {
    const handled: string[] = [];
    const { user, input, run } = mount({
      intercept: (line) => (line.startsWith("node ") ? () => handled.push(line) : null),
    });
    await user.type(input, "node a.js{Enter}");
    await user.type(input, "!!{Enter}");
    expect(handled).toEqual(["node a.js", "node a.js"]);
    expect(texts()).toEqual(["recrue@kali:~$ node a.js", "recrue@kali:~$ !!", "node a.js"]);
    expect(run.session.history).toEqual(["node a.js", "node a.js"]);
    expect(run.actions()).toEqual([]);
    // Sans ligne interceptée, le moteur développe et journalise la ligne développée.
    await user.type(input, "echo z{Enter}");
    await user.type(input, "!!{Enter}");
    expect(run.actions()).toEqual([
      { type: "cmd", line: "echo z" },
      { type: "cmd", line: "echo z" },
    ]);
  });

  it("occupé : saisie bloquée (lecture seule), Entrée sans effet, Ctrl+C interrompt", async () => {
    const onInterrupt = vi.fn();
    const { user, input, rerender, run } = mount();
    rerender({ busy: true, onInterrupt });
    expect(input).toHaveAttribute("readonly");
    expect(input).toHaveAttribute("placeholder", "Script en cours — Ctrl+C pour l'arrêter");
    await user.type(input, "whoami{Enter}");
    expect(input).toHaveValue("");
    expect(run.actions()).toEqual([]);
    await user.keyboard("{Control>}c{/Control}");
    expect(onInterrupt).toHaveBeenCalledTimes(1);
    expect(texts()).toEqual(["^C"]);
    // La KeyBar aussi.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Interrompre (Ctrl+C)" }), { isPrimary: true, button: 0 });
    expect(onInterrupt).toHaveBeenCalledTimes(2);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Barre verticale (pipe)" }), { isPrimary: true, button: 0 });
    expect(input).toHaveValue("");

    rerender({});
    expect(input).not.toHaveAttribute("readonly");
    await user.type(input, "whoami{Enter}");
    expect(run.actions()).toEqual([{ type: "cmd", line: "whoami" }]);
  });

  it("input() du script : la saisie est envoyée au script, l'invite du script remplace celle du shell", async () => {
    const onInput = vi.fn();
    const { user, input, rerender, run } = mount();
    rerender({ busy: true, inputPrompt: "Nom ? ", onInput });
    expect(input).not.toHaveAttribute("readonly");
    expect(screen.getByText("Nom ?")).toBeInTheDocument();
    await user.type(input, "Kevin{Enter}");
    expect(onInput).toHaveBeenCalledWith("Kevin");
    expect(input).toHaveValue("");
    expect(run.actions()).toEqual([]);
  });
  it("ssh : saisie masquée (type password), rien d'affiché après l'invite, jamais interceptée", async () => {
    const intercept = vi.fn(() => null);
    const { user, input, run } = mount({ intercept });
    await user.type(input, "ssh admin@10.10.0.10{Enter}");
    expect(intercept).toHaveBeenCalledTimes(1);
    expect(input).toHaveAttribute("type", "text");
    expect(screen.getByText("Are you sure you want to continue connecting (yes/no/[fingerprint])?")).toBeInTheDocument();
    expect(input).toHaveAccessibleName("Réponse demandée : Are you sure you want to continue connecting (yes/no/[fingerprint])?");
    expect(input).toHaveAttribute("autocomplete", "off");
    await user.type(input, "yes{Enter}");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "new-password");
    expect(input).toHaveAccessibleName("Mot de passe demandé : admin@10.10.0.10's password:");
    await user.type(input, "python secret.py{Enter}");
    // Ligne lue par ssh : ni interceptée, ni affichée.
    expect(intercept).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("log")).not.toHaveTextContent("secret");
    expect(texts()).toContain("admin@10.10.0.10's password: ");
    expect(texts()).toContain("Permission denied, please try again.");
    // Ligne vide : transmise à ssh (un essai de plus).
    await user.type(input, "{Enter}");
    expect(run.actions()).toEqual([
      { type: "cmd", line: "ssh admin@10.10.0.10" },
      { type: "cmd", line: "yes" },
      { type: "cmd", line: "python secret.py" },
      { type: "cmd", line: "" },
    ]);
    // Ni historique ni complétion dans le champ du mot de passe.
    await user.keyboard("{ArrowUp}{Tab}");
    expect(input).toHaveValue("");
  });

  it("Ctrl+C (clavier ou KeyBar) pendant un programme interactif : interrupt journalisé, retour au shell", async () => {
    const onInterrupt = vi.fn();
    const { user, input, run } = mount({ onInterrupt });
    await user.type(input, "ssh admin@10.10.0.10{Enter}");
    await user.type(input, "yes{Enter}");
    await user.type(input, "abc");
    await user.keyboard("{Control>}c{/Control}");
    expect(onInterrupt).not.toHaveBeenCalled();
    expect(input).toHaveAttribute("type", "text");
    expect(input).toHaveAccessibleName("Commande");
    expect(input).toHaveValue("");
    expect(texts()).toContain("admin@10.10.0.10's password: ^C");
    expect(input.closest("label")).toHaveTextContent("recrue@kali:~$");
    expect(run.actions().map((a) => a.type)).toEqual(["cmd", "cmd", "interrupt"]);

    await user.type(input, "ssh admin@10.10.0.10{Enter}");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Interrompre (Ctrl+C)" }), { isPrimary: true, button: 0 });
    expect(run.actions().map((a) => a.type)).toEqual(["cmd", "cmd", "interrupt", "cmd", "interrupt"]);
    expect(input).toHaveAttribute("type", "text");
    // Sans programme interactif : Ctrl+C n'est pas journalisé.
    await user.keyboard("{Control>}c{/Control}");
    expect(run.actions()).toHaveLength(5);
  });

  it("partie restaurée au milieu d'une saisie de mot de passe : champ masqué", () => {
    const def = getMission("initiation")!;
    const run = MissionRun.restore(def, [
      { type: "cmd", line: "ssh admin@10.10.0.10" },
      { type: "cmd", line: "yes" },
    ], AT);
    render(<Terminal run={run} />);
    const input = screen.getByLabelText("Mot de passe demandé : admin@10.10.0.10's password:");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "new-password");
  });
});
