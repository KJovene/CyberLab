import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_STORAGE_KEY } from "@/lib/themes";

const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

import { ThemeSync } from "./ThemeSync";

const fetchMock = vi.fn();
const account = (theme: string) =>
  new Response(JSON.stringify({ theme }), { status: 200, headers: { "content-type": "application/json" } });

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ThemeSync", () => {
  it("réapplique le thème en cache au montage", () => {
    nav.pathname = "/connexion";
    localStorage.setItem(THEME_STORAGE_KEY, "minuit");
    render(<ThemeSync />);
    expect(document.documentElement.dataset.theme).toBe("minuit");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("page connectée : le thème du compte gagne", async () => {
    nav.pathname = "/";
    localStorage.setItem(THEME_STORAGE_KEY, "noir");
    fetchMock.mockResolvedValue(account("clair"));
    render(<ThemeSync />);
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("clair"));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("clair");
  });

  it("relit le compte en quittant la connexion, pas aux autres navigations", async () => {
    nav.pathname = "/connexion";
    fetchMock.mockResolvedValue(account("clair-contraste"));
    const { rerender } = render(<ThemeSync />);
    expect(fetchMock).not.toHaveBeenCalled();
    nav.pathname = "/";
    rerender(<ThemeSync />);
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("clair-contraste"));
    nav.pathname = "/atelier";
    rerender(<ThemeSync />);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
