import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeEditor, type CodeEditorHandle } from "@/components/atelier/CodeEditor";
import { keyboardBand } from "./keyboard";
import { SymbolBar, type SymbolKey } from "./SymbolBar";

afterEach(cleanup);

describe("SymbolBar", () => {
  it("propose les symboles du code et Tab, seulement sur écran tactile", () => {
    render(<SymbolBar onInsert={() => {}} />);
    const bar = screen.getByRole("toolbar", { name: "Symboles de code" });
    expect(bar).toHaveClass("hidden", "coarse:flex");
    const labels = screen.getAllByRole("button").map((b) => b.textContent);
    expect(labels).toEqual(["Tab", "(", ")", "[", "]", "{", "}", ":", "=", "'", '"', "#", "_"]);
  });

  it("insère au pointerdown sans prendre le focus (pointeur principal seulement)", () => {
    const onInsert = vi.fn();
    render(<SymbolBar onInsert={onInsert} />);
    const paren = screen.getByRole("button", { name: "Parenthèse ouvrante" });
    expect(fireEvent.pointerDown(paren, { isPrimary: false, button: 0, pointerId: 2 })).toBe(true);
    expect(onInsert).not.toHaveBeenCalled();
    // `false` : l'événement est annulé (preventDefault) — le focus reste dans l'éditeur.
    expect(fireEvent.pointerDown(paren, { isPrimary: true, button: 0, pointerId: 1 })).toBe(false);
    expect(onInsert).toHaveBeenCalledWith("(");
    // Le clic qui suit le pointerdown n'insère pas une deuxième fois.
    fireEvent.click(paren, { detail: 1 });
    expect(onInsert).toHaveBeenCalledTimes(1);
  });

  it("Tab indente de 4 espaces", () => {
    const onInsert = vi.fn();
    render(<SymbolBar onInsert={onInsert} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Indenter (4 espaces)" }), { isPrimary: true, button: 0 });
    expect(onInsert).toHaveBeenCalledWith("    ");
  });

  it("reste utilisable au clavier (clic sans pointeur)", () => {
    const onInsert = vi.fn();
    render(<SymbolBar onInsert={onInsert} />);
    fireEvent.click(screen.getByRole("button", { name: "Dièse (commentaire)" }), { detail: 0 });
    expect(onInsert).toHaveBeenCalledWith("#");
  });

  it("jeu de touches selon le langage du fichier : HTML, configuration (ini et texte) ; Python et JavaScript gardent le leur", () => {
    const labels = () => screen.getAllByRole("button").map((b) => b.textContent);
    const { rerender } = render(<SymbolBar language="html" onInsert={() => {}} />);
    expect(labels()).toEqual(["Tab", "<", ">", "/", "=", '"', "!"]);
    // Comptes utilisateur:mot de passe, réglages, commentaires, chemins et balises Apache (P6-R4).
    const conf = ["Tab", ":", "=", "#", "/", "<", ">", "-", "!"];
    rerender(<SymbolBar language="ini" onInsert={() => {}} />);
    expect(labels()).toEqual(conf);
    rerender(<SymbolBar language="text" onInsert={() => {}} />);
    expect(labels()).toEqual(conf);
    const code = ["Tab", "(", ")", "[", "]", "{", "}", ":", "=", "'", '"', "#", "_"];
    rerender(<SymbolBar language="js" onInsert={() => {}} />);
    expect(labels()).toEqual(code);
    rerender(<SymbolBar language="python" onInsert={() => {}} />);
    expect(labels()).toEqual(code);
    // Scripts bash : tubes, variables, redirections, listes, guillemets, commentaires, options, chemins.
    rerender(<SymbolBar language="bash" onInsert={() => {}} />);
    expect(labels()).toEqual(["Tab", "|", "$", ">", "&", ";", '"', "'", "#", "-", "~", "/"]);
  });

  it("jeu de touches fourni (terminal) : nom de la barre, touches d'action (sans insertion) et de texte", () => {
    const onInsert = vi.fn();
    const action = vi.fn();
    render(<SymbolBar label="Touches du terminal" keys={[{ label: "Tab", aria: "Complétion", action }, { label: "|", aria: "Tube", text: "|" }]} onInsert={onInsert} />);
    const bar = screen.getByRole("toolbar", { name: "Touches du terminal" });
    expect(bar).toHaveClass("hidden", "coarse:flex");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Complétion" }), { isPrimary: true, button: 0 });
    expect(action).toHaveBeenCalledTimes(1);
    expect(onInsert).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Tube" }), { isPrimary: true, button: 0 });
    expect(onInsert).toHaveBeenCalledWith("|");
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("chaque touche a un nom accessible", () => {
    for (const language of ["html", "ini", "python"] as const) {
      const { unmount } = render(<SymbolBar language={language} onInsert={() => {}} />);
      for (const b of screen.getAllByRole("button")) expect(b.getAttribute("aria-label")).toBeTruthy();
      unmount();
    }
  });
});

describe("SymbolBar : le clavier virtuel reste ouvert", () => {
  // jsdom ne mesure rien : CodeMirror a besoin de rectangles (vides) pour placer le curseur.
  beforeAll(() => {
    const empty = { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {} } as DOMRect;
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => empty;
  });

  function Harness() {
    const editor = useRef<CodeEditorHandle>(null);
    const [value, setValue] = useState("");
    return (
      <div>
        <CodeEditor ref={editor} value={value} onChange={setValue} language="python" label="Code de test.py" />
        <SymbolBar onInsert={(text) => editor.current?.insert(text)} />
      </div>
    );
  }

  it("toucher une touche insère au curseur sans jamais retirer le focus de l'éditeur", async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness />);
    const content = await vi.waitFor(() => {
      const el = container.querySelector<HTMLElement>(".cm-content");
      if (!el) throw new Error("éditeur pas encore chargé");
      return el;
    });
    act(() => content.focus());
    const blurs = vi.fn();
    content.addEventListener("blur", blurs);

    await user.pointer({ keys: "[MouseLeft]", target: screen.getByRole("button", { name: "Parenthèse ouvrante" }) });
    await user.click(screen.getByRole("button", { name: "Crochet ouvrant" }));

    expect(content.textContent).toBe("([");
    expect(document.activeElement).toBe(content);
    expect(blurs).not.toHaveBeenCalled();
  });

  it("touchstart et mousedown sont annulés (WebKit déplace le focus sur ces événements)", () => {
    render(<SymbolBar onInsert={() => {}} />);
    const key = screen.getByRole("button", { name: "Deux-points" });
    expect(fireEvent.touchStart(key, { touches: [{ clientX: 1, clientY: 1 }] })).toBe(false);
    expect(fireEvent.mouseDown(key)).toBe(false);
  });

  it("un clic sans pointerdown (lecteur d'écran) insère ; le clic qui suit un toucher, non", () => {
    const onInsert = vi.fn();
    render(<SymbolBar onInsert={onInsert} />);
    const key = screen.getByRole("button", { name: "Égal" });
    fireEvent.click(key, { detail: 1 });
    expect(onInsert).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(key, { isPrimary: true, button: 0 });
    fireEvent.click(key, { detail: 0 });
    expect(onInsert).toHaveBeenCalledTimes(2);
  });

  it("après un toucher (doigt, stylet), un clic tardif dans les 500 ms n'insère pas une deuxième fois", () => {
    vi.useFakeTimers();
    try {
      const onInsert = vi.fn();
      render(<SymbolBar onInsert={onInsert} />);
      const key = screen.getByRole("button", { name: "Égal" });
      for (const pointerType of ["touch", "pen"]) {
        onInsert.mockClear();
        fireEvent.pointerDown(key, { isPrimary: true, button: 0, pointerType });
        fireEvent.pointerUp(key, { isPrimary: true, button: 0, pointerType });
        act(() => vi.advanceTimersByTime(350));
        fireEvent.click(key, { detail: 1 });
        expect(onInsert, pointerType).toHaveBeenCalledTimes(1);
        // Bien plus tard, un clic (lecteur d'écran, clavier) insère de nouveau.
        act(() => vi.advanceTimersByTime(600));
        fireEvent.click(key, { detail: 0 });
        expect(onInsert, pointerType).toHaveBeenCalledTimes(2);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("au clavier : un seul arrêt de tabulation, les flèches passent d'une touche à l'autre", () => {
    render(<SymbolBar onInsert={() => {}} />);
    const keys = screen.getAllByRole("button");
    expect(keys.map((k) => k.tabIndex)).toEqual(keys.map((_, i) => (i === 0 ? 0 : -1)));
    act(() => keys[0].focus());
    fireEvent.keyDown(keys[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(keys[1]);
    expect(keys[1].tabIndex).toBe(0);
    expect(keys[0].tabIndex).toBe(-1);
    fireEvent.keyDown(keys[1], { key: "ArrowLeft" });
    fireEvent.keyDown(keys[0], { key: "ArrowLeft" });
    expect(document.activeElement).toBe(keys.at(-1));
    fireEvent.keyDown(keys.at(-1)!, { key: "Home" });
    expect(document.activeElement).toBe(keys[0]);
    fireEvent.keyDown(keys[0], { key: "End" });
    expect(document.activeElement).toBe(keys.at(-1));
  });

  it("survol visible, distinct du focus (contour Sodium global)", () => {
    render(<SymbolBar onInsert={() => {}} />);
    for (const key of screen.getAllByRole("button")) {
      expect(key.className).toMatch(/hover:bg-/);
      expect(key.className).toMatch(/hover:border-/);
    }
  });
});

describe("SymbolBar : au-dessus du clavier virtuel", () => {
  class FakeViewport extends EventTarget {
    width = 390;
    height = 844;
    offsetTop = 0;
    offsetLeft = 0;
    scale = 1;
  }
  let viewport: FakeViewport;
  let coarse = true;

  beforeEach(() => {
    viewport = new FakeViewport();
    coarse = true;
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    Object.defineProperty(document.documentElement, "clientHeight", { value: 844, configurable: true });
    vi.stubGlobal(
      "matchMedia",
      vi.fn((media: string) => ({
        media,
        matches: media.includes("coarse") ? coarse : false,
        addEventListener() {},
        removeEventListener() {},
      })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, "visualViewport");
    Reflect.deleteProperty(document.documentElement, "clientHeight");
  });

  function Panel() {
    return (
      <>
        <div>
          <div className="cm-content" contentEditable tabIndex={0} data-testid="code" />
          <SymbolBar onInsert={() => {}} />
        </div>
        <input aria-label="Commande" />
      </>
    );
  }

  const toolbar = () => screen.getByRole("toolbar", { name: "Symboles de code" });
  const openKeyboard = (height: number) =>
    act(() => {
      viewport.height = height;
      viewport.dispatchEvent(new Event("resize"));
    });

  it("clavier ouvert, éditeur focalisé : barre fixée sur le bas de la zone visible ; refermé : à sa place", async () => {
    render(<Panel />);
    const inFlow = toolbar().parentElement;
    act(() => screen.getByTestId("code").focus());
    openKeyboard(500);
    await vi.waitFor(() => expect(toolbar().parentElement).toBe(document.body));
    expect(toolbar().style.transform).toBe("translate3d(0px, 500px, 0px) translateY(-100%)");
    expect(toolbar().style.width).toBe("390px");
    expect(toolbar()).toHaveClass("fixed");
    expect(keyboardBand()).toEqual({ visibleTop: 0, barTop: 500 });

    // iOS fait défiler la zone visible : la barre suit.
    act(() => {
      viewport.offsetTop = 100;
      viewport.dispatchEvent(new Event("scroll"));
    });
    expect(toolbar().style.transform).toBe("translate3d(0px, 600px, 0px) translateY(-100%)");

    openKeyboard(844);
    await vi.waitFor(() => expect(toolbar().parentElement).toBe(inFlow));
    expect(toolbar().style.transform).toBe("");
    expect(keyboardBand()).toBeNull();
  });

  it("le focus quitte l'éditeur (terminal, autre champ) : la barre reprend sa place", async () => {
    render(<Panel />);
    const inFlow = toolbar().parentElement;
    act(() => screen.getByTestId("code").focus());
    openKeyboard(500);
    await vi.waitFor(() => expect(toolbar().parentElement).toBe(document.body));
    act(() => screen.getByLabelText("Commande").focus());
    await vi.waitFor(() => expect(toolbar().parentElement).toBe(inFlow));
    expect(keyboardBand()).toBeNull();
  });

  it("flottante, elle respecte les bords arrondis et l'encoche (zones sûres gauche et droite)", async () => {
    render(<Panel />);
    act(() => screen.getByTestId("code").focus());
    openKeyboard(500);
    await vi.waitFor(() => expect(toolbar().parentElement).toBe(document.body));
    expect(toolbar().className).toContain("pl-[max(0.25rem,env(safe-area-inset-left))]");
    expect(toolbar().className).toContain("pr-[max(0.25rem,env(safe-area-inset-right))]");
  });

  it("champ servi fourni (`focusTarget`) : flotte quand ce champ a le focus, pas pour un éditeur", async () => {
    function Field() {
      const target = useRef<HTMLInputElement>(null);
      return (
        <>
          <div className="cm-content" contentEditable tabIndex={0} data-testid="code" />
          <input ref={target} aria-label="Commande" />
          <SymbolBar onInsert={() => {}} focusTarget={target} />
        </>
      );
    }
    render(<Field />);
    const inFlow = toolbar().parentElement;
    act(() => screen.getByTestId("code").focus());
    openKeyboard(500);
    await new Promise((r) => setTimeout(r, 40));
    expect(toolbar().parentElement).toBe(inFlow);
    act(() => screen.getByLabelText("Commande").focus());
    await vi.waitFor(() => expect(toolbar().parentElement).toBe(document.body));
    expect(keyboardBand()).toEqual({ visibleTop: 0, barTop: 500 });
  });

  it("flottante, son jeu de touches change (invite de mot de passe, retour au shell) : la bande est republiée", async () => {
    // jsdom ne mesure rien : 7 touches par rangée de 48 px ; ResizeObserver simulé, déclenché à la main.
    const observers: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private cb: () => void) {}
        observe() {
          observers.push(this.cb);
        }
        disconnect() {
          observers.splice(observers.indexOf(this.cb), 1);
        }
        unobserve() {}
      },
    );
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.getAttribute("role") === "toolbar" ? Math.ceil(this.querySelectorAll("button").length / 7) * 48 : 0;
      },
    });
    try {
      const many: SymbolKey[] = Array.from({ length: 14 }, (_, i) => ({ label: `k${i}`, aria: `Touche ${i}`, text: String(i) }));
      const one: SymbolKey[] = [{ label: "Ctrl+C", aria: "Interrompre", action: () => {} }];
      function Field({ keys }: { keys: SymbolKey[] }) {
        const target = useRef<HTMLInputElement>(null);
        return (
          <>
            <input ref={target} aria-label="Commande" />
            <SymbolBar onInsert={() => {}} keys={keys} label="Touches" focusTarget={target} />
          </>
        );
      }
      const bar = () => screen.getByRole("toolbar", { name: "Touches" });
      const { rerender } = render(<Field keys={many} />);
      act(() => screen.getByLabelText("Commande").focus());
      openKeyboard(500);
      await vi.waitFor(() => expect(bar().parentElement).toBe(document.body));
      expect(keyboardBand()).toEqual({ visibleTop: 0, barTop: 404 });
      const resized = () => act(() => observers.forEach((cb) => cb()));

      rerender(<Field keys={one} />);
      resized();
      expect(keyboardBand()).toEqual({ visibleTop: 0, barTop: 452 });
      rerender(<Field keys={many} />);
      resized();
      expect(keyboardBand()).toEqual({ visibleTop: 0, barTop: 404 });

      // Revenue à sa place : plus observée.
      openKeyboard(844);
      await vi.waitFor(() => expect(bar().parentElement).not.toBe(document.body));
      expect(observers).toHaveLength(0);
    } finally {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
    }
  });

  it("pointeur fin (souris) : jamais déplacée", async () => {
    coarse = false;
    render(<Panel />);
    act(() => screen.getByTestId("code").focus());
    openKeyboard(500);
    await new Promise((r) => setTimeout(r, 50));
    expect(toolbar().parentElement).not.toBe(document.body);
  });
});
