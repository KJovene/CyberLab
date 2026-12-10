import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { palettes } from "@/components/ui/tokens";
import { THEME_STORAGE_KEY } from "@/lib/themes";
import { themeScript } from "./theme-script";

type ThemeClient = typeof import("./theme-client");
/** Module neuf à chaque test (il garde un compteur de choix et une file d'enregistrements). */
let client: ThemeClient;
const fetchMock = vi.fn();

const html = () => document.documentElement;
const meta = () => document.querySelector('meta[name="theme-color"]')!;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(async () => {
  vi.resetModules();
  client = await import("./theme-client");
  localStorage.clear();
  html().removeAttribute("data-theme");
  document.head.innerHTML = '<meta name="theme-color" content="#0F1B2D">';
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("script d'avant affichage", () => {
  const run = () => new Function(themeScript())();

  it("applique le thème en cache et la couleur de la barre du navigateur", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "clair");
    run();
    expect(html().dataset.theme).toBe("clair");
    expect(meta().getAttribute("content")).toBe(palettes.clair.encre);
  });

  it.each([null, "inconnu", "__proto__", "toString"])("thème par défaut pour un cache %j", (value) => {
    if (value !== null) localStorage.setItem(THEME_STORAGE_KEY, value);
    run();
    expect(html().dataset.theme).toBe("cyberlab");
    expect(meta().getAttribute("content")).toBe(palettes.cyberlab.encre);
  });

  it("sans localStorage utilisable : thème par défaut, sans erreur", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("refusé");
    });
    expect(run).not.toThrow();
    expect(html().dataset.theme).toBe("cyberlab");
    vi.restoreAllMocks();
  });
});

describe("theme-client", () => {
  it("applyTheme pose data-theme, theme-color, et prévient les abonnés", () => {
    const listener = vi.fn();
    const unsubscribe = client.subscribe(listener);
    client.applyTheme("noir");
    expect(html().dataset.theme).toBe("noir");
    expect(meta().getAttribute("content")).toBe("#000000");
    expect(client.currentTheme()).toBe("noir");
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    client.applyTheme("minuit");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("currentTheme : défaut si l'attribut manque ou est inconnu", () => {
    expect(client.currentTheme()).toBe("cyberlab");
    html().dataset.theme = "bizarre";
    expect(client.currentTheme()).toBe("cyberlab");
  });

  it("chooseTheme applique, met en cache et enregistre sur le compte", async () => {
    fetchMock.mockResolvedValue(json(200, { theme: "clair" }));
    await expect(client.chooseTheme("clair")).resolves.toBe(true);
    expect(html().dataset.theme).toBe("clair");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("clair");
    expect(fetchMock).toHaveBeenCalledWith("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme: "clair" }),
    });
  });

  it("chooseTheme renvoie false si l'enregistrement échoue (le thème reste appliqué)", async () => {
    fetchMock.mockResolvedValueOnce(json(500, { error: "x" }));
    await expect(client.chooseTheme("minuit")).resolves.toBe(false);
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(client.chooseTheme("noir")).resolves.toBe(false);
    expect(html().dataset.theme).toBe("noir");
  });

  it("enregistrements dans l'ordre des choix", async () => {
    const order: string[] = [];
    let release!: () => void;
    fetchMock.mockImplementationOnce(async (_u: string, init: RequestInit) => {
      await new Promise<void>((r) => (release = r));
      order.push(init.body as string);
      return json(200, {});
    });
    fetchMock.mockImplementationOnce(async (_u: string, init: RequestInit) => {
      order.push(init.body as string);
      return json(200, {});
    });
    const a = client.chooseTheme("clair");
    const b = client.chooseTheme("noir");
    await Promise.resolve();
    release();
    await Promise.all([a, b]);
    expect(order).toEqual([JSON.stringify({ theme: "clair" }), JSON.stringify({ theme: "noir" })]);
  });

  it("syncFromAccount : le thème du compte gagne et remplace le cache", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "noir");
    client.applyTheme("noir");
    fetchMock.mockResolvedValue(json(200, { theme: "clair" }));
    await client.syncFromAccount();
    expect(fetchMock).toHaveBeenCalledWith("/api/settings", { cache: "no-store" });
    expect(html().dataset.theme).toBe("clair");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("clair");
  });

  it("syncFromAccount : sans session ou réponse illisible, rien ne change", async () => {
    client.applyTheme("minuit");
    fetchMock.mockResolvedValueOnce(json(401, { error: "Connexion requise." }));
    await client.syncFromAccount();
    fetchMock.mockResolvedValueOnce(json(200, { theme: "rose" }));
    await client.syncFromAccount();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await client.syncFromAccount();
    expect(html().dataset.theme).toBe("minuit");
  });

  it("syncFromAccount : un choix fait pendant la lecture n'est pas écrasé", async () => {
    let answer!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => (answer = r)));
    const sync = client.syncFromAccount();
    fetchMock.mockResolvedValueOnce(json(200, { theme: "noir" }));
    await client.chooseTheme("noir");
    answer(json(200, { theme: "clair" }));
    await sync;
    expect(html().dataset.theme).toBe("noir");
  });
});
