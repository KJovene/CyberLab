import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keyboardBand } from "@/components/input/keyboard";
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

  it("la barre de touches insère au curseur et garde le focus (jamais de blur)", async () => {
    const { input } = setup();
    const user = userEvent.setup();
    await user.type(input, "cat a  grep b");
    input.setSelectionRange(6, 6);
    const blurs = vi.fn();
    input.addEventListener("blur", blurs);
    await user.pointer({ keys: "[MouseLeft]", target: screen.getByRole("button", { name: "Barre verticale (tube)" }) });
    expect(input).toHaveValue("cat a | grep b");
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(7);
    // Remplace la sélection, comme une frappe.
    input.setSelectionRange(0, 3);
    await user.click(screen.getByRole("button", { name: "Dollar (variable)" }));
    expect(input).toHaveValue("$ a | grep b");
    expect(input.selectionStart).toBe(1);
    expect(input).toHaveFocus();
    expect(blurs).not.toHaveBeenCalled();
  });

  it("barre de touches : touchstart et mousedown annulés (WebKit déplacerait le focus)", () => {
    setup();
    const pipe = screen.getByRole("button", { name: "Barre verticale (tube)" });
    expect(fireEvent.touchStart(pipe, { touches: [{ clientX: 1, clientY: 1 }] })).toBe(false);
    expect(fireEvent.mouseDown(pipe)).toBe(false);
  });

  it("barre de touches : complétion, historique, Ctrl+C, puis les symboles du shell ; cibles de 44 px et survol", () => {
    setup();
    const bar = screen.getByRole("toolbar", { name: "Touches du terminal" });
    expect(bar).toHaveClass("hidden", "coarse:flex");
    const keys = within(bar).getAllByRole("button");
    // « ^C » (notation du terminal) : libellé court, pour que les 14 touches tiennent en deux rangées à 375 px.
    expect(keys.map((b) => b.textContent)).toEqual(["Tab", "↑", "↓", "^C", "|", "$", ">", "&", ";", "~", "/", "-", '"', "'"]);
    expect(within(bar).getByRole("button", { name: "Interrompre (Ctrl+C)" })).toHaveTextContent("^C");
    for (const k of keys) {
      expect(k.getAttribute("aria-label")).toBeTruthy();
      expect(k).toHaveClass("min-h-11", "min-w-11");
      expect(k.className).toMatch(/hover:bg-/);
    }
  });

  it("barre de touches : Tab complète (comme la touche Tab), il n'insère pas d'espaces", async () => {
    const { user, input } = setup();
    await user.type(input, "nm");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Tabulation (complétion)" }), { isPrimary: true, button: 0 });
    expect(input).toHaveValue("nmap ");
    expect(input).toHaveFocus();
  });

  it("invite de mot de passe : pas de symboles (ni complétion, ni historique), seulement Ctrl+C", async () => {
    const { user, input } = setup();
    await user.type(input, "ssh admin@10.10.0.10{Enter}");
    await user.type(input, "yes{Enter}");
    expect(input).toHaveAttribute("type", "password");
    const bar = screen.getByRole("toolbar", { name: "Touches du terminal" });
    expect(within(bar).getAllByRole("button").map((b) => b.textContent)).toEqual(["^C"]);
    fireEvent.pointerDown(within(bar).getByRole("button", { name: "Interrompre (Ctrl+C)" }), { isPrimary: true, button: 0 });
    expect(input).toHaveAttribute("type", "text");
    // De retour au shell : toutes les touches.
    expect(within(bar).getAllByRole("button")).toHaveLength(14);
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

  it("la barre de touches est affichée sur écran tactile et ignore les pointeurs secondaires", () => {
    const { input } = setup();
    expect(screen.getByRole("toolbar")).toHaveClass("coarse:flex");
    const pipe = screen.getByRole("button", { name: "Barre verticale (tube)" });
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

  it("les suggestions rétrécissent et défilent plutôt que de pousser la ligne de saisie (écran court, clavier ouvert)", async () => {
    const { user, input } = setup();
    await user.type(input, "c{Tab}");
    expect(screen.getByRole("group", { name: "Suggestions" })).toHaveClass("min-h-0", "overflow-y-auto");
    expect(input.closest("label")).not.toHaveClass("shrink");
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
    // La barre de touches aussi.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Interrompre (Ctrl+C)" }), { isPrimary: true, button: 0 });
    expect(onInterrupt).toHaveBeenCalledTimes(2);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Barre verticale (tube)" }), { isPrimary: true, button: 0 });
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

  it("Ctrl+C (clavier ou barre de touches) pendant un programme interactif : interrupt journalisé, retour au shell", async () => {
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

describe("Terminal : barre de touches au-dessus du clavier virtuel", () => {
  class FakeViewport extends EventTarget {
    width = 390;
    height = 844;
    offsetTop = 0;
    offsetLeft = 0;
    scale = 1;
  }
  let viewport: FakeViewport;

  beforeEach(() => {
    viewport = new FakeViewport();
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    Object.defineProperty(document.documentElement, "clientHeight", { value: 844, configurable: true });
    vi.stubGlobal(
      "matchMedia",
      vi.fn((media: string) => ({ media, matches: media.includes("coarse"), addEventListener() {}, removeEventListener() {} })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, "visualViewport");
    Reflect.deleteProperty(document.documentElement, "clientHeight");
  });

  const toolbar = () => screen.getByRole("toolbar", { name: "Touches du terminal" });
  const openKeyboard = (height: number) =>
    act(() => {
      viewport.height = height;
      viewport.dispatchEvent(new Event("resize"));
    });

  it("champ focalisé, clavier ouvert : barre posée sur le clavier, ligne de saisie relevée au-dessus ; refermé : à sa place", async () => {
    const { input } = setup();
    const row = input.closest("label")!;
    // jsdom ne mesure rien : la ligne de saisie est en bas de l'écran (800 à 840 px), sous le clavier.
    row.getBoundingClientRect = () => {
      const lift = parseFloat(row.style.marginBottom || "0");
      return { top: 800 - lift, bottom: 840 - lift, left: 0, right: 390, width: 390, height: 40, x: 0, y: 800 - lift, toJSON() {} } as DOMRect;
    };
    const inFlow = toolbar().parentElement;
    act(() => input.focus());
    openKeyboard(500);
    await vi.waitFor(() => expect(toolbar().parentElement).toBe(document.body));
    expect(toolbar().style.transform).toBe("translate3d(0px, 500px, 0px) translateY(-100%)");
    // Barre de hauteur nulle dans jsdom : elle commence à 500 px ; la ligne de saisie finit juste au-dessus.
    expect(keyboardBand()).toEqual({ visibleTop: 0, barTop: 500 });
    await vi.waitFor(() => expect(row.style.marginBottom).toBe("340px"));
    expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(500);

    // Toucher une touche dans cette position : insérée, focus gardé.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Barre verticale (tube)" }), { isPrimary: true, button: 0, pointerType: "touch" });
    expect(input).toHaveValue("|");
    expect(input).toHaveFocus();

    openKeyboard(844);
    await vi.waitFor(() => expect(toolbar().parentElement).toBe(inFlow));
    expect(keyboardBand()).toBeNull();
    expect(row.style.marginBottom).toBe("");
  });

  it("le focus quitte le champ : la barre reprend sa place et la ligne de saisie aussi", async () => {
    const { input } = setup();
    const row = input.closest("label")!;
    row.getBoundingClientRect = () => ({ top: 800, bottom: 840, left: 0, right: 390, width: 390, height: 40, x: 0, y: 800, toJSON() {} }) as DOMRect;
    const inFlow = toolbar().parentElement;
    act(() => input.focus());
    openKeyboard(500);
    await vi.waitFor(() => expect(toolbar().parentElement).toBe(document.body));
    act(() => input.blur());
    await vi.waitFor(() => expect(toolbar().parentElement).toBe(inFlow));
    expect(row.style.marginBottom).toBe("");
  });
});
