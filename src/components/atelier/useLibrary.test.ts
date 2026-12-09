import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pathError, SAVE_DELAY_MS, useLibrary } from "./useLibrary";

type Call = { method: string; url: string; body?: unknown; contentType?: string | null; keepalive?: boolean };

/** Serveur de fichiers factice (mêmes routes et codes que l'API). */
function fakeServer(initial: Record<string, string>) {
  const files = new Map(Object.entries(initial));
  const calls: Call[] = [];
  /** Réponse imposée à la prochaine requête d'une méthode donnée. */
  const failNext: Record<string, { status: number; error: string; persist?: boolean } | undefined> = {};
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const lang = (p: string) => (p.endsWith(".py") ? "python" : "js");

  const handler = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const contentType = new Headers(init.headers).get("content-type");
    calls.push({ method, url, body, contentType, ...(init.keepalive ? { keepalive: true } : {}) });
    const forced = failNext[method];
    if (forced) {
      if (!forced.persist) failNext[method] = undefined;
      return json({ error: forced.error }, forced.status);
    }
    if (url === "/api/files") {
      if (method === "GET") {
        const list = [...files.keys()].sort().map((path) => ({ path, language: lang(path), updatedAt: "", size: 0 }));
        return json({ files: list });
      }
      if (files.has(body.path)) return json({ error: "Un fichier porte déjà ce nom." }, 409);
      files.set(body.path, body.content ?? "");
      return json({ path: body.path, language: lang(body.path), content: body.content ?? "", updatedAt: "" }, 201);
    }
    const path = decodeURIComponent(url.slice("/api/files/".length));
    if (method === "GET") {
      if (!files.has(path)) return json({ error: "Fichier introuvable." }, 404);
      return json({ path, language: lang(path), content: files.get(path), updatedAt: "" });
    }
    if (method === "PUT") {
      files.set(path, body.content);
      return json({ path, language: lang(path), content: body.content, updatedAt: "" });
    }
    if (method === "PATCH") {
      if (files.has(body.to)) return json({ error: "Un fichier porte déjà ce nom." }, 409);
      files.set(body.to, files.get(path)!);
      files.delete(path);
      return json({ path: body.to });
    }
    if (method === "DELETE") {
      files.delete(path);
      return new Response(null, { status: 204 });
    }
    return json({ error: "?" }, 405);
  });
  return { files, calls, failNext, handler };
}

let server: ReturnType<typeof fakeServer>;

beforeEach(() => {
  server = fakeServer({ "exemples/bonjour.py": 'print("Bonjour")\n', "exemples/requete_http.js": "// js\n" });
  vi.stubGlobal("fetch", server.handler);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function loaded() {
  const hook = renderHook(() => useLibrary());
  await waitFor(() => expect(hook.result.current.current?.path).toBe("exemples/bonjour.py"));
  return hook;
}

const puts = () => server.calls.filter((c) => c.method === "PUT");

describe("pathError", () => {
  it("valide le nom comme le serveur", () => {
    expect(pathError("algos/tri.py")).toBeNull();
    expect(pathError("main.js")).toBeNull();
    expect(pathError("")).toMatch(/Donne un nom/);
    expect(pathError("notes.txt")).toMatch(/\.py.*\.js/);
    expect(pathError("../x.py")).toMatch(/Nom invalide/);
    expect(pathError("/abs.py")).toMatch(/Nom invalide/);
    expect(pathError("a".repeat(118) + ".py")).toMatch(/Nom invalide/);
  });
});

describe("useLibrary", () => {
  it("liste la bibliothèque avant d'ouvrir un fichier, puis ouvre le premier", async () => {
    const { result } = await loaded();
    expect(server.calls[0]).toMatchObject({ method: "GET", url: "/api/files" });
    expect(result.current.files?.map((f) => f.path)).toEqual(["exemples/bonjour.py", "exemples/requete_http.js"]);
    expect(result.current.current).toMatchObject({ language: "python", content: 'print("Bonjour")\n' });
    expect(result.current.save.state).toBe("idle");
  });

  it(`enregistre ${SAVE_DELAY_MS} ms après la dernière frappe (une seule requête JSON)`, async () => {
    const { result } = await loaded();
    vi.useFakeTimers();
    act(() => result.current.edit("print(1)"));
    expect(result.current.save.state).toBe("dirty");
    await act(() => vi.advanceTimersByTimeAsync(600));
    act(() => result.current.edit("print(12)"));
    await act(() => vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1));
    expect(puts()).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(1));
    await act(async () => {});
    expect(puts()).toEqual([
      { method: "PUT", url: "/api/files/exemples/bonjour.py", body: { content: "print(12)" }, contentType: "application/json" },
    ]);
    expect(result.current.save.state).toBe("saved");
  });

  it("flush() enregistre tout de suite (avant une exécution)", async () => {
    const { result } = await loaded();
    act(() => result.current.edit("print(2)"));
    let ok = false;
    await act(async () => {
      ok = await result.current.flush();
    });
    expect(ok).toBe(true);
    expect(server.files.get("exemples/bonjour.py")).toBe("print(2)");
    expect(result.current.save.state).toBe("saved");
  });

  it("échec d'enregistrement : message de l'API, le contenu de l'éditeur est conservé", async () => {
    const { result } = await loaded();
    server.failNext.PUT = { status: 413, error: "Fichier trop volumineux (100 Ko au maximum)." };
    act(() => result.current.edit("x = 1"));
    let ok = true;
    await act(async () => {
      ok = await result.current.flush();
    });
    expect(ok).toBe(false);
    expect(result.current.save).toEqual({
      state: "error",
      message: "Fichier trop volumineux (100 Ko au maximum). Tes modifications restent dans l'éditeur.",
    });
    expect(result.current.current?.content).toBe("x = 1");
    // Le contenu reste à enregistrer : un nouvel essai réussit.
    await act(async () => {
      ok = await result.current.flush();
    });
    expect(ok).toBe(true);
    expect(server.files.get("exemples/bonjour.py")).toBe("x = 1");
  });

  it("changer de fichier enregistre d'abord ; un brouillon non enregistré est gardé", async () => {
    const { result } = await loaded();
    act(() => result.current.edit("a = 1"));
    let opened: Promise<void> = Promise.resolve();
    act(() => {
      opened = result.current.open("exemples/requete_http.js");
    });
    // Pendant l'ouverture, le fichier affiché est encore l'ancien : `opening` le signale.
    expect(result.current.opening).toBe("exemples/requete_http.js");
    await act(() => opened);
    expect(result.current.opening).toBeNull();
    expect(server.files.get("exemples/bonjour.py")).toBe("a = 1");
    expect(result.current.current).toMatchObject({ path: "exemples/requete_http.js", language: "js", content: "// js\n" });

    server.failNext.PUT = { status: 409, error: "Limite atteinte." };
    act(() => result.current.edit("let perdu = false;"));
    await act(() => result.current.open("exemples/bonjour.py"));
    await act(() => result.current.open("exemples/requete_http.js"));
    expect(result.current.current?.content).toBe("let perdu = false;");
  });

  it("crée un fichier (POST JSON) et l'ouvre ; erreurs du serveur et de validation renvoyées", async () => {
    const { result } = await loaded();
    let error: string | null = "";
    await act(async () => {
      error = await result.current.create("../x.py");
    });
    expect(error).toMatch(/Nom invalide/);
    expect(server.calls.some((c) => c.method === "POST")).toBe(false);

    await act(async () => {
      error = await result.current.create("algos/tri.py");
    });
    expect(error).toBeNull();
    expect(server.calls.find((c) => c.method === "POST")).toMatchObject({
      body: { path: "algos/tri.py", content: "" },
      contentType: "application/json",
    });
    expect(result.current.files?.map((f) => f.path)).toEqual([
      "algos/tri.py",
      "exemples/bonjour.py",
      "exemples/requete_http.js",
    ]);
    expect(result.current.current).toMatchObject({ path: "algos/tri.py", content: "" });

    await act(async () => {
      error = await result.current.create("algos/tri.py");
    });
    expect(error).toBe("Un fichier porte déjà ce nom.");
  });

  it("renomme le fichier ouvert (le langage suit l'extension)", async () => {
    const { result } = await loaded();
    act(() => result.current.edit("print(3)"));
    let error: string | null = "";
    await act(async () => {
      error = await result.current.rename("exemples/bonjour.py", "salut.js");
    });
    expect(error).toBeNull();
    // Les modifications partent sur l'ancien chemin avant le renommage.
    expect(server.files.get("salut.js")).toBe("print(3)");
    expect(result.current.current).toMatchObject({ path: "salut.js", language: "js" });
    expect(result.current.files?.map((f) => f.path)).toEqual(["exemples/requete_http.js", "salut.js"]);
  });

  it("supprime le fichier ouvert sans le recréer par un enregistrement en attente", async () => {
    const { result } = await loaded();
    vi.useFakeTimers();
    act(() => result.current.edit("modifié"));
    let error: string | null = "";
    await act(async () => {
      error = await result.current.remove("exemples/bonjour.py");
    });
    expect(error).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2));
    expect(server.files.has("exemples/bonjour.py")).toBe(false);
    expect(puts()).toHaveLength(0);
    expect(result.current.current).toBeNull();
    expect(result.current.files?.map((f) => f.path)).toEqual(["exemples/requete_http.js"]);
  });

  it("liste impossible : message d'erreur", async () => {
    server.failNext.GET = { status: 500, error: "Erreur interne." };
    const { result } = renderHook(() => useLibrary());
    await waitFor(() => expect(result.current.loadError).toBe("Erreur interne."));
    expect(result.current.files).toBeNull();
  });

  describe("brouillons (fichiers quittés avant d'être enregistrés)", () => {
    const BONJOUR = "exemples/bonjour.py";
    const JS = "exemples/requete_http.js";
    const leave = (event: "beforeunload" | "pagehide") => {
      const e = new Event(event, { cancelable: true });
      act(() => {
        window.dispatchEvent(e);
      });
      return e;
    };

    it("échec puis changement de fichier : brouillon signalé, fermeture toujours protégée", async () => {
      const { result } = await loaded();
      server.failNext.PUT = { status: 409, error: "Limite atteinte.", persist: true };
      // Trop gros pour une requête keepalive : la fermeture doit avertir.
      act(() => result.current.edit("x".repeat(70_000)));
      await act(() => result.current.open(JS));
      expect(result.current.current?.path).toBe(JS);
      expect(result.current.save.state).toBe("idle");
      expect(result.current.unsaved).toEqual([BONJOUR]);
      expect(leave("beforeunload").defaultPrevented).toBe(true);
    });

    it("fermeture : brouillon et frappes en attente partent en keepalive, sans avertir", async () => {
      const { result } = await loaded();
      server.failNext.PUT = { status: 409, error: "Limite atteinte.", persist: true };
      act(() => result.current.edit("a = 1"));
      await act(() => result.current.open(JS));
      server.failNext.PUT = undefined;
      act(() => result.current.edit("let b = 2;"));
      expect(leave("beforeunload").defaultPrevented).toBe(false);
      const sent = server.calls.filter((c) => c.method === "PUT" && c.keepalive);
      expect(sent.map((c) => [c.url, c.body])).toEqual([
        [`/api/files/${BONJOUR}`, { content: "a = 1" }],
        [`/api/files/${JS}`, { content: "let b = 2;" }],
      ]);
      await waitFor(() => expect(result.current.unsaved).toEqual([]));
      expect(server.files.get(BONJOUR)).toBe("a = 1");
      expect(server.files.get(JS)).toBe("let b = 2;");
    });

    it("pagehide envoie tout de suite ce qui attendait le délai d'enregistrement", async () => {
      const { result } = await loaded();
      act(() => result.current.edit("print(4)"));
      leave("pagehide");
      expect(server.calls.at(-1)).toMatchObject({ method: "PUT", keepalive: true, body: { content: "print(4)" } });
      await waitFor(() => expect(result.current.save.state).toBe("saved"));
      expect(server.files.get(BONJOUR)).toBe("print(4)");
    });

    it("brouillon renvoyé après la prochaine requête réussie", async () => {
      const { result } = await loaded();
      server.failNext.PUT = { status: 503, error: "Indisponible." };
      act(() => result.current.edit("a = 2"));
      await act(() => result.current.open(JS));
      await waitFor(() => expect(result.current.unsaved).toEqual([]));
      expect(server.files.get(BONJOUR)).toBe("a = 2");
    });

    it("revenir au contenu enregistré efface le brouillon", async () => {
      const { result } = await loaded();
      const original = server.files.get(BONJOUR)!;
      server.failNext.PUT = { status: 409, error: "Limite atteinte.", persist: true };
      act(() => result.current.edit("a = 3"));
      await act(() => result.current.open(JS));
      await act(() => result.current.open(BONJOUR));
      expect(result.current.current?.content).toBe("a = 3");
      act(() => result.current.edit(original));
      await act(() => result.current.open(JS));
      expect(result.current.unsaved).toEqual([]);
      expect(leave("beforeunload").defaultPrevented).toBe(false);
      expect(server.files.get(BONJOUR)).toBe(original);
    });

    it("ouverture impossible : le fichier affiché n'est pas mis en brouillon", async () => {
      const { result } = await loaded();
      const original = server.files.get(BONJOUR)!;
      server.failNext.PUT = { status: 409, error: "Limite atteinte.", persist: true };
      act(() => result.current.edit("x = 1"));
      server.failNext.GET = { status: 500, error: "Erreur interne." };
      await act(() => result.current.open(JS));
      expect(result.current.current).toMatchObject({ path: BONJOUR, content: "x = 1" });
      expect(result.current.unsaved).toEqual([BONJOUR]);
      // Annulation à la main : plus rien de non enregistré, aucun brouillon fantôme.
      act(() => result.current.edit(original));
      expect(result.current.unsaved).toEqual([]);
      expect(leave("beforeunload").defaultPrevented).toBe(false);
    });
  });
});

describe("useLibrary dans une mission (chargement à la demande, lecture pour le terminal)", () => {
  it("enabled: false : aucune requête au montage", async () => {
    renderHook(() => useLibrary({ enabled: false }));
    await act(async () => {});
    expect(server.calls).toEqual([]);
  });

  it("read() liste d'abord la bibliothèque (exemples créés), puis lit le fichier, sans l'ouvrir", async () => {
    const { result } = renderHook(() => useLibrary({ enabled: false }));
    let read: Awaited<ReturnType<typeof result.current.read>> | null = null;
    await act(async () => {
      read = await result.current.read("exemples/requete_http.js");
    });
    expect(read).toEqual({ ok: true, file: { path: "exemples/requete_http.js", language: "js", content: "// js\n" } });
    expect(server.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET /api/files",
      "GET /api/files/exemples/requete_http.js",
    ]);
    expect(result.current.files?.map((f) => f.path)).toEqual(["exemples/bonjour.py", "exemples/requete_http.js"]);
    expect(result.current.current).toBeNull();

    // Liste déjà connue : une seule lecture de plus.
    await act(async () => {
      read = await result.current.read("exemples/bonjour.py");
    });
    expect(server.calls.filter((c) => c.url === "/api/files")).toHaveLength(1);
  });

  it("read() : fichier absent → missing ; erreur du serveur → message", async () => {
    const { result } = renderHook(() => useLibrary({ enabled: false }));
    let read: Awaited<ReturnType<typeof result.current.read>> | null = null;
    await act(async () => {
      read = await result.current.read("inexistant.py");
    });
    expect(read).toEqual({ ok: false, missing: true });
    server.failNext.GET = { status: 500, error: "Erreur interne." };
    await act(async () => {
      read = await result.current.read("exemples/bonjour.py");
    });
    expect(read).toEqual({ ok: false, missing: false, error: "Erreur interne." });
  });

  it("read() du fichier ouvert : contenu de l'éditeur, même non enregistré, sans requête", async () => {
    const { result } = await loaded();
    act(() => result.current.edit("print('modifié')"));
    const before = server.calls.length;
    let read: Awaited<ReturnType<typeof result.current.read>> | null = null;
    await act(async () => {
      read = await result.current.read("exemples/bonjour.py");
    });
    expect(read).toEqual({ ok: true, file: { path: "exemples/bonjour.py", language: "python", content: "print('modifié')" } });
    expect(server.calls.slice(before).filter((c) => c.method === "GET")).toEqual([]);
  });

  it("list() rafraîchit la liste sans ouvrir de fichier", async () => {
    const { result } = renderHook(() => useLibrary({ enabled: false }));
    let list: Awaited<ReturnType<typeof result.current.list>> | null = null;
    await act(async () => {
      list = await result.current.list();
    });
    expect(list).toEqual({
      files: [
        { path: "exemples/bonjour.py", language: "python" },
        { path: "exemples/requete_http.js", language: "js" },
      ],
    });
    expect(result.current.current).toBeNull();
    expect(server.calls).toHaveLength(1);
  });

  it("enabled passe à vrai : la liste est chargée et le premier fichier ouvert", async () => {
    const { result, rerender } = renderHook(({ enabled }) => useLibrary({ enabled }), { initialProps: { enabled: false } });
    await act(async () => {});
    expect(server.calls).toEqual([]);
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.current?.path).toBe("exemples/bonjour.py"));
  });
});
