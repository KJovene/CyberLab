import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RAIL_ID, SIDEBAR_SCRIPT, SIDEBAR_STORAGE_KEY, readCollapsed, resetSidebarStateForTests, setCollapsed, subscribeCollapsed } from "./sidebarState";

beforeEach(() => {
  localStorage.clear();
  resetSidebarStateForTests();
});
afterEach(() => {
  document.body.innerHTML = "";
});

describe("état de la barre latérale", () => {
  it("dépliée par défaut", () => {
    expect(readCollapsed()).toBe(false);
  });

  it("mémorise l'état dans le navigateur et prévient les abonnés", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCollapsed(listener);
    setCollapsed(true);
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("reduite");
    expect(readCollapsed()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    setCollapsed(false);
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("ouverte");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("relit l'état enregistré (rechargement)", () => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, "reduite");
    expect(readCollapsed()).toBe(true);
  });

  it("suit un changement fait dans un autre onglet", () => {
    const listener = vi.fn();
    subscribeCollapsed(listener);
    localStorage.setItem(SIDEBAR_STORAGE_KEY, "reduite");
    window.dispatchEvent(new StorageEvent("storage", { key: SIDEBAR_STORAGE_KEY, newValue: "reduite" }));
    expect(listener).toHaveBeenCalled();
    expect(readCollapsed()).toBe(true);
  });

  it("le script d'avant affichage réduit la barre sans attendre React", () => {
    document.body.innerHTML = `<aside id="${RAIL_ID}"></aside>`;
    new Function(SIDEBAR_SCRIPT)();
    expect(document.getElementById(RAIL_ID)?.hasAttribute("data-reduite")).toBe(false);
    localStorage.setItem(SIDEBAR_STORAGE_KEY, "reduite");
    new Function(SIDEBAR_SCRIPT)();
    expect(document.getElementById(RAIL_ID)?.hasAttribute("data-reduite")).toBe(true);
  });
});
