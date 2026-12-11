import { Activity, createElement, type ComponentProps, type ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pathError, SAVE_DELAY_MS, useLibrary } from "./useLibrary";

type Call = {
  method: string;
  url: string;
  body?: unknown;
  contentType?: string | null;
  keepalive?: boolean;
  /** Version envoyée (`If-Match`), si présente. */
  ifMatch?: string;
};

/** Serveur de fichiers factice (mêmes routes, codes et contrôle de version que l'API). */
function fakeServer(initial: Record<string, string>) {
  const files = new Map(Object.entries(initial));
  /** Version (`updatedAt`) de chaque fichier : change à chaque écriture de contenu. */
  const versions = new Map([...files.keys()].map((p) => [p, ""]));
  let clock = 0;
  const bump = (path: string) => {
    const v = new Date(Date.UTC(2026, 0, 1) + ++clock).toISOString();
    versions.set(path, v);
    return v;
  };
  for (const p of files.keys()) bump(p);
  const calls: Call[] = [];
  /** Réponse imposée à la prochaine requête d'une méthode donnée. */
  const failNext: Record<string, { status: number; error: string; persist?: boolean; code?: string } | undefined> = {};
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const lang = (p: string) => (p.endsWith(".py") ? "python" : p.endsWith(".sh") ? "bash" : "js");
  const file = (path: string) => ({ path, language: lang(path), content: files.get(path), updatedAt: versions.get(path) });
  const stale = () => json({ error: "Ce fichier a été modifié ailleurs.", code: "stale" }, 409);
  const notFound = () => json({ error: "Fichier introuvable." }, 404);

  const handler = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const headers = new Headers(init.headers);
    const contentType = headers.get("content-type");
    const ifMatch = headers.get("if-match");
    calls.push({
      method,
      url,
      body,
      contentType,
      ...(init.keepalive ? { keepalive: true } : {}),
      ...(ifMatch !== null ? { ifMatch } : {}),
    });
    const forced = failNext[method];
    if (forced) {
      if (!forced.persist) failNext[method] = undefined;
      return json({ error: forced.error, ...(forced.code ? { code: forced.code } : {}) }, forced.status);
    }
    if (url === "/api/files") {
      if (method === "GET") {
        const list = [...files.keys()].sort().map((path) => ({ path, language: lang(path), updatedAt: versions.get(path), size: 0 }));
        return json({ files: list });
      }
      if (files.has(body.path)) return json({ error: "Un fichier porte déjà ce nom." }, 409);
      files.set(body.path, body.content ?? "");
      bump(body.path);
      return json(file(body.path), 201);
    }
    const path = decodeURIComponent(url.slice("/api/files/".length));
    if (method === "GET") return files.has(path) ? json(file(path)) : notFound();
    // Écritures : jamais de création (POST), version contrôlée si `If-Match`.
    if (!files.has(path)) return notFound();
    if (ifMatch !== null && ifMatch !== versions.get(path)) return stale();
    if (method === "PUT") {
      files.set(path, body.content);
      bump(path);
      return json(file(path));
    }
    if (method === "PATCH") {
      if (files.has(body.to)) return json({ error: "Un fichier porte déjà ce nom." }, 409);
      files.set(body.to, files.get(path)!);
      versions.set(body.to, versions.get(path)!);
      files.delete(path);
      versions.delete(path);
      return json({ path: body.to, updatedAt: versions.get(body.to) });
    }
    if (method === "DELETE") {
      files.delete(path);
      versions.delete(path);
      return new Response(null, { status: 204 });
    }
    return json({ error: "?" }, 405);
  });

  /** Modification faite ailleurs (autre onglet, onglet Code d'une mission). */
  const external = (path: string, content: string | null) => {
    if (content === null) {
      files.delete(path);
      versions.delete(path);
    } else {
      files.set(path, content);
      bump(path);
    }
  };
  return { files, versions, calls, failNext, handler, external };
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

  it("preferredLanguage : le premier fichier de ce langage s'ouvre ; sans fichier de ce langage, le premier de la liste", async () => {
    server.files.set("outils/verif.sh", "echo ok\n");
    server.versions.set("outils/verif.sh", "2026-01-02T00:00:00.000Z");
    const bash = renderHook(() => useLibrary({ preferredLanguage: "bash" }));
    await waitFor(() => expect(bash.result.current.current).toMatchObject({ path: "outils/verif.sh", language: "bash" }));
    bash.unmount();
    server.files.delete("outils/verif.sh");
    const none = renderHook(() => useLibrary({ preferredLanguage: "bash" }));
    await waitFor(() => expect(none.result.current.current?.path).toBe("exemples/bonjour.py"));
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
      {
        method: "PUT",
        url: "/api/files/exemples/bonjour.py",
        body: { content: "print(12)" },
        contentType: "application/json",
        // Version sur laquelle porte la modification : celle lue à l'ouverture.
        ifMatch: expect.stringMatching(/^2026-/),
      },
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

    it("fermeture : brouillon et frappes en attente partent en keepalive (avec leur version), sans avertir", async () => {
      const { result } = await loaded();
      // Échec passager : le brouillon pourra encore être enregistré.
      server.failNext.PUT = { status: 503, error: "Indisponible.", persist: true };
      act(() => result.current.edit("a = 1"));
      await act(() => result.current.open(JS));
      server.failNext.PUT = undefined;
      act(() => result.current.edit("let b = 2;"));
      const before = new Map(server.versions);
      expect(leave("beforeunload").defaultPrevented).toBe(false);
      const sent = server.calls.filter((c) => c.method === "PUT" && c.keepalive);
      expect(sent.map((c) => [c.url, c.body, c.ifMatch])).toEqual([
        [`/api/files/${BONJOUR}`, { content: "a = 1" }, before.get(BONJOUR)],
        [`/api/files/${JS}`, { content: "let b = 2;" }, before.get(JS)],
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

    it("sauvegarde de sortie refusée (409, 404) alors que la page reste ouverte : conflit affiché, rien de perdu", async () => {
      for (const [change, conflict] of [
        ["version de la mission", "stale"],
        [null, "missing"],
      ] as const) {
        const { result, unmount } = await loaded();
        server.external(BONJOUR, change);
        act(() => result.current.edit("ma version"));
        leave("pagehide");
        expect(server.calls.at(-1)).toMatchObject({ method: "PUT", keepalive: true, body: { content: "ma version" } });
        await waitFor(() => expect(result.current.conflict).toBe(conflict));
        expect(result.current.save.state).toBe("error");
        expect(result.current.current?.content).toBe("ma version");
        expect(result.current.unsaved).toEqual([BONJOUR]);
        // Plus rien ne part sans le choix du joueur ; la fermeture avertit.
        const sent = server.calls.length;
        expect(leave("beforeunload").defaultPrevented).toBe(true);
        expect(server.calls).toHaveLength(sent);
        unmount();
        server.external(BONJOUR, 'print("Bonjour")\n');
      }
    });

    it("sauvegarde de sortie en échec passager : erreur affichée, nouvel essai au retour du réseau", async () => {
      const { result } = await loaded();
      server.failNext.PUT = { status: 503, error: "Indisponible." };
      act(() => result.current.edit("print(5)"));
      leave("pagehide");
      await waitFor(() => expect(result.current.save).toEqual({ state: "error", message: "Indisponible. Tes modifications restent dans l'éditeur." }));
      expect(result.current.unsaved).toEqual([BONJOUR]);
      act(() => {
        window.dispatchEvent(new Event("online"));
      });
      await waitFor(() => expect(result.current.save.state).toBe("saved"));
      expect(server.files.get(BONJOUR)).toBe("print(5)");
    });

    it("brouillon refusé par une sauvegarde de sortie : signalé avec le message du serveur", async () => {
      const { result } = await loaded();
      server.failNext.PUT = { status: 503, error: "Indisponible.", persist: true };
      act(() => result.current.edit("a = 1"));
      await act(() => result.current.open(JS));
      server.failNext.PUT = { status: 409, error: "Limite atteinte." };
      leave("pagehide");
      expect(server.calls.at(-1)).toMatchObject({ method: "PUT", keepalive: true, body: { content: "a = 1" } });
      await waitFor(() => expect(result.current.unsavedErrors).toEqual({ [BONJOUR]: "Limite atteinte." }));
      expect(result.current.unsaved).toEqual([BONJOUR]);
      expect(leave("beforeunload").defaultPrevented).toBe(true);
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

describe("useLibrary : même fichier ouvert ailleurs (versions et conflits)", () => {
  const BONJOUR = "exemples/bonjour.py";
  const JS = "exemples/requete_http.js";
  const STALE_VIEW = { state: "error", message: "Ce fichier a été modifié ailleurs. Tes modifications restent dans l'éditeur." };
  const leave = () => {
    const e = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(e);
    });
    return e.defaultPrevented;
  };
  const flush = async (result: { current: ReturnType<typeof useLibrary> }) => {
    let ok = false;
    await act(async () => {
      ok = await result.current.flush();
    });
    return ok;
  };
  const resolve = async (result: { current: ReturnType<typeof useLibrary> }, choice: "reload" | "overwrite") => {
    let error: string | null = "";
    await act(async () => {
      error = await result.current.resolveConflict(choice);
    });
    return error;
  };

  it("chaque enregistrement porte la version sur laquelle il se fonde, mise à jour après chaque succès", async () => {
    const { result } = await loaded();
    const v0 = server.versions.get(BONJOUR);
    act(() => result.current.edit("a = 1"));
    expect(await flush(result)).toBe(true);
    const v1 = server.versions.get(BONJOUR);
    act(() => result.current.edit("a = 2"));
    expect(await flush(result)).toBe(true);
    expect(puts().map((c) => c.ifMatch)).toEqual([v0, v1]);
    expect(server.files.get(BONJOUR)).toBe("a = 2");
  });

  it("modifié ailleurs : 409, le contenu reste (conflit, rien ne part, fermeture protégée) ; « Recharger » reprend la version enregistrée", async () => {
    const { result } = await loaded();
    server.external(BONJOUR, "version de la mission");
    act(() => result.current.edit("ma version"));
    expect(await flush(result)).toBe(false);
    expect(server.files.get(BONJOUR)).toBe("version de la mission");
    expect(result.current.conflict).toBe("stale");
    expect(result.current.save).toEqual(STALE_VIEW);
    expect(result.current.current?.content).toBe("ma version");
    expect(result.current.unsaved).toEqual([BONJOUR]);
    // Frappes pendant le conflit : suivies, jamais envoyées avant le choix.
    const sent = puts().length;
    act(() => result.current.edit("ma version 2"));
    expect(await flush(result)).toBe(false);
    expect(puts()).toHaveLength(sent);
    expect(result.current.save).toEqual(STALE_VIEW);
    expect(leave()).toBe(true);
    expect(server.calls.filter((c) => c.keepalive)).toEqual([]);

    expect(await resolve(result, "reload")).toBeNull();
    expect(result.current.conflict).toBeNull();
    expect(result.current.current?.content).toBe("version de la mission");
    expect(result.current.save.state).toBe("idle");
    expect(leave()).toBe(false);
    // Les enregistrements reprennent sur la nouvelle version.
    const reloaded = server.versions.get(BONJOUR);
    act(() => result.current.edit("version de la mission + suite"));
    expect(await flush(result)).toBe(true);
    expect(puts().at(-1)?.ifMatch).toBe(reloaded);
    expect(server.files.get(BONJOUR)).toBe("version de la mission + suite");
  });

  it("« Écraser avec ma version » : enregistrée sans contrôle de version, puis enregistrements normaux", async () => {
    const { result } = await loaded();
    server.external(BONJOUR, "version de la mission");
    act(() => result.current.edit("ma version"));
    await flush(result);
    expect(result.current.conflict).toBe("stale");
    expect(await resolve(result, "overwrite")).toBeNull();
    expect(puts().at(-1)).toMatchObject({ body: { content: "ma version" } });
    expect(puts().at(-1)).not.toHaveProperty("ifMatch");
    expect(server.files.get(BONJOUR)).toBe("ma version");
    expect(result.current.conflict).toBeNull();
    expect(result.current.save.state).toBe("saved");
    expect(result.current.unsaved).toEqual([]);
    const v = server.versions.get(BONJOUR);
    act(() => result.current.edit("ma version 2"));
    expect(await flush(result)).toBe(true);
    expect(puts().at(-1)?.ifMatch).toBe(v);
  });

  it("supprimé ou renommé ailleurs : 404 (jamais recréé par l'enregistrement) ; « Recréer » passe par POST, « Abandonner » ferme", async () => {
    const { result } = await loaded();
    server.external(BONJOUR, null);
    act(() => result.current.edit("ma version"));
    expect(await flush(result)).toBe(false);
    expect(server.files.has(BONJOUR)).toBe(false);
    expect(result.current.conflict).toBe("missing");
    expect(result.current.save).toEqual({
      state: "error",
      message: "Ce fichier a été supprimé ou renommé ailleurs. Tes modifications restent dans l'éditeur.",
    });
    expect(await resolve(result, "overwrite")).toBeNull();
    expect(server.calls.at(-1)).toMatchObject({ method: "POST", body: { path: BONJOUR, content: "ma version" } });
    expect(server.files.get(BONJOUR)).toBe("ma version");
    expect(result.current.conflict).toBeNull();

    server.external(BONJOUR, null);
    act(() => result.current.edit("encore"));
    await flush(result);
    expect(result.current.conflict).toBe("missing");
    expect(await resolve(result, "reload")).toBeNull();
    expect(result.current.current).toBeNull();
    expect(result.current.files?.map((f) => f.path)).toEqual([JS]);
    expect(server.files.has(BONJOUR)).toBe(false);
    expect(leave()).toBe(false);
  });

  it("retour sur la page (Activity) : le fichier ouvert sans modification est relu ; avec des modifications, il ne l'est pas", async () => {
    let mode: "visible" | "hidden" = "visible";
    const wrapper = ({ children }: { children: ReactNode }) => createElement(Activity, { mode } as ComponentProps<typeof Activity>, children);
    const { result, rerender } = renderHook(() => useLibrary(), { wrapper });
    await waitFor(() => expect(result.current.current?.path).toBe(BONJOUR));
    mode = "hidden";
    rerender();
    // Onglet Code d'une mission : le même fichier y est modifié et enregistré.
    server.external(BONJOUR, "modifié dans la mission");
    mode = "visible";
    rerender();
    await waitFor(() => expect(result.current.current?.content).toBe("modifié dans la mission"));
    expect(result.current.save.state).toBe("idle");
    // La frappe suivante part sur la bonne version : rien n'est perdu.
    act(() => result.current.edit("modifié dans la mission + ici"));
    expect(await flush(result)).toBe(true);
    expect(server.files.get(BONJOUR)).toBe("modifié dans la mission + ici");

    // Modifications non enregistrées ici : pas relu (elles seraient perdues), le conflit sera signalé.
    act(() => result.current.edit("frappe non enregistrée"));
    mode = "hidden";
    rerender();
    server.external(BONJOUR, "encore ailleurs");
    mode = "visible";
    rerender();
    await act(async () => {});
    expect(result.current.current?.content).toBe("frappe non enregistrée");
    await waitFor(() => expect(result.current.conflict).toBe("stale"));
    expect(server.files.get(BONJOUR)).toBe("encore ailleurs");
  });

  it("fenêtre de nouveau active (focus) : le fichier ouvert sans modification est relu", async () => {
    const { result } = await loaded();
    server.external(BONJOUR, "modifié dans un autre onglet");
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(result.current.current?.content).toBe("modifié dans un autre onglet"));
    // Supprimé ailleurs, rien de non enregistré : fermé, la liste est relue (premier fichier ouvert).
    server.external(BONJOUR, null);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(result.current.current?.path).toBe(JS));
    expect(result.current.files?.map((f) => f.path)).toEqual([JS]);
  });

  it("brouillon d'un fichier modifié ailleurs : refusé (signalé), jamais écrasé ; rouvert, il est montré en conflit", async () => {
    const { result } = await loaded();
    server.failNext.PUT = { status: 503, error: "Indisponible.", persist: true };
    act(() => result.current.edit("brouillon"));
    await act(() => result.current.open(JS));
    expect(result.current.unsaved).toEqual([BONJOUR]);
    server.failNext.PUT = undefined;
    server.external(BONJOUR, "ailleurs");
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(result.current.unsavedErrors).toEqual({ [BONJOUR]: "Ce fichier a été modifié ailleurs." }));
    expect(server.files.get(BONJOUR)).toBe("ailleurs");
    await act(() => result.current.open(BONJOUR));
    expect(result.current.current?.content).toBe("brouillon");
    expect(result.current.conflict).toBe("stale");
    expect(result.current.save).toEqual(STALE_VIEW);
    expect(await resolve(result, "overwrite")).toBeNull();
    expect(server.files.get(BONJOUR)).toBe("brouillon");
    expect(result.current.unsaved).toEqual([]);
  });
});

describe("useLibrary : brouillons refusés", () => {
  const BONJOUR = "exemples/bonjour.py";
  const JS = "exemples/requete_http.js";
  const leave = () => {
    const e = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(e);
    });
    return e.defaultPrevented;
  };

  it("un brouillon refusé n'arrête pas les suivants ; il reste signalé avec son message, et protège la fermeture jusqu'à ce qu'il soit revu", async () => {
    const { result } = await loaded();
    server.external("c.py", "");
    // Deux brouillons (serveur indisponible), puis un troisième fichier affiché.
    server.failNext.PUT = { status: 503, error: "Indisponible.", persist: true };
    act(() => result.current.edit("x".repeat(10)));
    await act(() => result.current.open(JS));
    act(() => result.current.edit("let b = 2;"));
    await act(() => result.current.open("c.py"));
    expect(result.current.unsaved).toEqual([BONJOUR, JS]);

    // Retour du réseau : le premier brouillon est refusé (trop gros), le second part quand même.
    server.failNext.PUT = { status: 413, error: "Fichier trop volumineux (100 Ko au maximum)." };
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(server.files.get(JS)).toBe("let b = 2;"));
    await waitFor(() => expect(result.current.unsaved).toEqual([BONJOUR]));
    expect(result.current.unsavedErrors).toEqual({ [BONJOUR]: "Fichier trop volumineux (100 Ko au maximum)." });
    // Refusé : plus renvoyé tel quel, mais la fermeture avertit tant que le joueur ne l'a pas revu.
    const sent = puts().length;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await act(async () => {});
    expect(puts()).toHaveLength(sent);
    expect(leave()).toBe(true);

    // Revu (rouvert : contenu et message du refus affichés), puis quitté : la fermeture n'avertit plus.
    server.failNext.PUT = { status: 413, error: "Fichier trop volumineux (100 Ko au maximum).", persist: true };
    await act(() => result.current.open(BONJOUR));
    expect(result.current.current?.content).toBe("x".repeat(10));
    expect(result.current.save).toEqual({
      state: "error",
      message: "Fichier trop volumineux (100 Ko au maximum). Tes modifications restent dans l'éditeur.",
    });
    await act(() => result.current.open("c.py"));
    expect(result.current.unsaved).toEqual([BONJOUR]);
    expect(leave()).toBe(false);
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
