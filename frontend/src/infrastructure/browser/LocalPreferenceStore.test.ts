// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalPreferenceStore } from "./LocalPreferenceStore";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("LocalPreferenceStore", () => {
  const store = new LocalPreferenceStore();

  it("garde, relit et oublie un réglage", () => {
    expect(store.read("cle")).toBeNull();
    store.write("cle", "valeur");
    expect(store.read("cle")).toBe("valeur");
    store.remove("cle");
    expect(store.read("cle")).toBeNull();
  });

  it("stockage refusé ou plein : aucune erreur", () => {
    for (const method of ["getItem", "setItem", "removeItem"] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error("refusé");
      });
    }
    expect(store.read("cle")).toBeNull();
    expect(() => store.write("cle", "x")).not.toThrow();
    expect(() => store.remove("cle")).not.toThrow();
  });
});
