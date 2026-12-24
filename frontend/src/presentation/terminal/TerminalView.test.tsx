// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TerminalScreen } from "@/domain/TerminalScreen";
import { keyboardBand } from "../input/keyboard";
import { TerminalView } from "./TerminalView";

const PROMPT = "recrue@kali:~$ ";
const submitted = vi.fn();

/** Terminal relié à un faux shell, qui répond « recrue » à toute commande. */
function Terminal({ typed = [] }: { typed?: readonly string[] }) {
  const [screenState, setScreen] = useState(TerminalScreen.EMPTY);
  const [history, setHistory] = useState(typed);
  return (
    <TerminalView
      lines={screenState.lines}
      prompt={PROMPT}
      isMasked={false}
      history={history}
      onSubmit={(line) => {
        submitted(line);
        setHistory([...history, line]);
        setScreen(screenState.withEntry({ prompt: PROMPT, line, output: { stdout: "recrue\n", stderr: "", exitCode: 0, clear: false } }));
      }}
      onInterrupt={(line) => setScreen(screenState.withPrompt(PROMPT, `${line}^C`))}
      onClear={() => setScreen(screenState.cleared())}
    />
  );
}

function setup(typed?: readonly string[]) {
  const user = userEvent.setup();
  render(<Terminal typed={typed} />);
  return { user, input: screen.getByLabelText<HTMLInputElement>("Commande") };
}

beforeEach(() => submitted.mockReset());
afterEach(cleanup);

describe("Terminal", () => {
  it("transmet la ligne telle quelle, affiche la sortie et vide le champ", async () => {
    const { user, input } = setup();
    await user.type(input, " whoami {Enter}");
    expect(submitted).toHaveBeenCalledExactlyOnceWith(" whoami ");
    expect(screen.getByRole("log")).toHaveTextContent("recrue");
    expect(input).toHaveValue("");
  });

  it("navigue dans l'historique, sans perdre la ligne commencée", async () => {
    const { user, input } = setup(["whoami", "pwd"]);
    await user.type(input, "brouillon");
    const values: string[] = [];
    for (const key of ["{ArrowUp}", "{ArrowUp}", "{ArrowUp}", "{ArrowDown}", "{ArrowDown}", "{ArrowDown}"]) {
      await user.keyboard(key);
      values.push(input.value);
    }
    expect(values).toEqual(["pwd", "whoami", "whoami", "pwd", "brouillon", "brouillon"]);
  });

  it("une ligne rappelée puis exécutée : l'historique repart de la fin", async () => {
    const { user, input } = setup(["un", "deux"]);
    await user.type(input, "{ArrowUp}{ArrowUp}{Enter}");
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(input).toHaveValue("deux");
  });

  it("sans historique, les flèches ne changent rien", async () => {
    const { user, input } = setup();
    await user.type(input, "ls{ArrowUp}{ArrowDown}");
    expect(input).toHaveValue("ls");
  });

  it("Ctrl+C affiche ^C et abandonne la ligne ; Ctrl+L vide l'écran", async () => {
    const { user, input } = setup();
    await user.type(input, "ls");
    await user.keyboard("{Control>}c{/Control}");
    expect(screen.getByRole("log")).toHaveTextContent("ls^C");
    expect(input).toHaveValue("");
    expect(submitted).not.toHaveBeenCalled();
    await user.keyboard("{Control>}l{/Control}");
    expect(screen.getByRole("log")).toBeEmptyDOMElement();
  });

  it("la touche Tab garde son rôle : la complétion n'est pas encore portée", async () => {
    const { user, input } = setup();
    await user.type(input, "nm");
    await user.tab();
    expect(input).toHaveValue("nm");
    expect(input).not.toHaveFocus();
  });

  it("500 caractères au plus, sans couper un emoji en deux", async () => {
    const { user, input } = setup();
    await user.click(input);
    await user.paste("a".repeat(498) + "👩‍💻👩‍💻");
    expect(input).toHaveValue("a".repeat(498));
    await user.paste("b".repeat(10));
    expect(input).toHaveValue("a".repeat(498) + "bb");
  });

  it("ligne pleine : une saisie au milieu est refusée, le curseur ne bouge pas", async () => {
    const { user, input } = setup();
    await user.click(input);
    await user.paste("a".repeat(500));
    input.setSelectionRange(10, 10);
    await user.keyboard("x");
    expect(input).toHaveValue("a".repeat(500));
    expect(input.selectionStart).toBe(10);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Dollar (variable)" }), { isPrimary: true, button: 0 });
    expect(input).toHaveValue("a".repeat(500));
    expect(input.selectionStart).toBe(10);
  });

  it("barre de touches : historique, Ctrl+C, puis les symboles du shell ; cibles de 44 px et survol", () => {
    setup();
    const bar = screen.getByRole("toolbar", { name: "Touches du terminal" });
    expect(bar).toHaveClass("hidden", "coarse:flex");
    const keys = within(bar).getAllByRole("button");
    expect(keys.map((b) => b.textContent)).toEqual(["↑", "↓", "^C", "|", "$", ">", "&", ";", "~", "/", "-", '"', "'"]);
    expect(within(bar).getByRole("button", { name: "Interrompre (Ctrl+C)" })).toHaveTextContent("^C");
    for (const k of keys) {
      expect(k.getAttribute("aria-label")).toBeTruthy();
      expect(k).toHaveClass("min-h-11", "min-w-11");
      expect(k.className).toMatch(/hover:bg-/);
    }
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

  it("a les attributs mobiles", () => {
    const { input } = setup();
    expect(input).toHaveAttribute("autocapitalize", "off");
    expect(input).toHaveAttribute("spellcheck", "false");
    expect(input).toHaveAttribute("autocorrect", "off");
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

  it("garde le journal collé en bas quand sa taille change (barre de touches)", async () => {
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
      // La zone rétrécit encore avant que l'événement scroll du recollage soit livré.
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

  it("l'invite est un élément distinct, en Sodium", async () => {
    const { user, input } = setup();
    await user.type(input, "whoami{Enter}");
    const p = screen.getByRole("log").querySelector(".text-sodium");
    expect(p).not.toBeNull();
    expect(p).not.toHaveTextContent("whoami");
  });
});

describe("Terminal : mot de passe demandé", () => {
  const SECRET = "Secret-du-test";
  const LABEL = "Mot de passe demandé : Password:";
  const interrupted = vi.fn();
  beforeEach(() => interrupted.mockReset());

  /** La première ligne ouvre un programme qui demande un mot de passe ; la suivante, ou Ctrl+C, le ferme. */
  function PasswordTerminal() {
    const [isMasked, setMasked] = useState(false);
    const leave = (line: string) => {
      submitted(line);
      setMasked(!isMasked);
    };
    const interrupt = (line: string) => {
      interrupted(line);
      setMasked(false);
    };
    const prompt = isMasked ? "Password: " : PROMPT;
    return (
      <TerminalView lines={[]} prompt={prompt} isMasked={isMasked} history={["whoami"]} onSubmit={leave} onInterrupt={interrupt} onClear={() => {}} />
    );
  }

  async function askPassword() {
    const user = userEvent.setup();
    const { container } = render(<PasswordTerminal />);
    const input = screen.getByLabelText<HTMLInputElement>("Commande");
    await user.type(input, "su{Enter}");
    submitted.mockReset();
    return { user, input, container };
  }

  it("le champ devient un champ de mot de passe, sans perdre le focus, puis redevient la ligne de commande", async () => {
    const { user, input } = await askPassword();
    expect(screen.getByLabelText(LABEL)).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "new-password");
    await user.keyboard(`${SECRET}{Enter}`);
    expect(submitted).toHaveBeenCalledExactlyOnceWith(SECRET);
    expect(screen.getByLabelText("Commande")).toBe(input);
    expect(input).toHaveAttribute("type", "text");
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
  });

  it("la saisie n'est écrite nulle part dans la page", async () => {
    const { user, input } = await askPassword();
    await user.keyboard(SECRET);
    expect(input).toHaveValue(SECRET);
    expect(document.documentElement.outerHTML).not.toContain(SECRET);
    await user.keyboard("{Enter}");
    expect(document.documentElement.outerHTML).not.toContain(SECRET);
  });

  it("une ligne vide est transmise", async () => {
    const { user } = await askPassword();
    await user.keyboard("{Enter}");
    expect(submitted).toHaveBeenCalledExactlyOnceWith("");
  });

  it("les flèches ne rappellent rien, ni pendant la saisie, ni la saisie ensuite", async () => {
    const { user, input } = await askPassword();
    await user.keyboard(`${SECRET}{ArrowUp}`);
    expect(input).toHaveValue(SECRET);
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveValue(SECRET);
    await user.keyboard("{Enter}{ArrowUp}");
    expect(input).toHaveValue("whoami");
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveValue("");
  });

  it("Ctrl+C au clavier et la touche ^C, seule de la barre, abandonnent la saisie", async () => {
    const { user, input } = await askPassword();
    await user.keyboard("abc{Control>}c{/Control}");
    expect(interrupted).toHaveBeenLastCalledWith("abc");
    expect(input).toHaveValue("");

    await user.keyboard("su{Enter}");
    const keys = within(screen.getByRole("toolbar", { name: "Touches du terminal" })).getAllByRole("button");
    expect(keys.map((key) => key.textContent)).toEqual(["^C"]);
    await user.click(keys[0]);
    expect(interrupted).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("Commande")).toHaveFocus();
    expect(within(screen.getByRole("toolbar")).getAllByRole("button")).toHaveLength(13);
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
