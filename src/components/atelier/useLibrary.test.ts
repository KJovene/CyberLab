import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pathError, SAVE_DELAY_MS, useLibrary } from "./useLibrary";

type Call = { method: string; url: string; body?: unknown; contentType?: string | null };

/** Serveur de fichiers factice (mêmes routes et codes que l'API). */
function fakeServer(initial: Record<string, string>) {
  const files = new Map(Object.entries(initial));
  const calls: Call[] = [];
  /** Réponse imposée à la prochaine requête d'une méthode donnée. */
  const failNext: Record<string, { status: number; error: string } | undefined> = {};
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const lang = (p: string) => (p.endsWith(".py") ? "python" : "js");

  const handler = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const contentType = new Headers(init.headers).get("content-type");
    calls.push({ method, url, body, contentType });
    const forced = failNext[method];
    if (forced) {
      failNext[method] = undefined;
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
});
