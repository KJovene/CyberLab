import { describe, expect, it } from "vitest";
import { loginPath, safeReturnPath } from "./returnPath";

describe("safeReturnPath", () => {
  it.each([
    ["/", "/"],
    ["/missions/initiation", "/missions/initiation"],
    ["/missions/initiation?onglet=terminal#x", "/missions/initiation?onglet=terminal#x"],
    ["/a/../missions", "/missions"],
    ["/missions?retour=//evil.example", "/missions?retour=//evil.example"],
  ])("garde le chemin interne %j", (input, expected) => {
    expect(safeReturnPath(input)).toBe(expected);
  });

  it.each([
    undefined,
    null,
    "",
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "javascript:alert(1)",
    "missions",
    "/\tevil",
    " /missions",
    ["/a", "/b"],
    // Segments « . » / « .. » normalisés en « // » (redirection ouverte) et barres obliques encodées.
    "/..//x",
    "/.//x",
    "/%2e%2e//x",
    "/%2e//x",
    "/%2E%2E//x",
    "/a/..//x",
    "/a/../..//x",
    "/\\x",
    "/%5cx",
    "/%5Cx",
    "/%2f%2fx",
    "/%2F/x",
    "/%",
  ])("remplace %j par /", (input) => {
    expect(safeReturnPath(input as never)).toBe("/");
  });
});

describe("loginPath", () => {
  it("garde le chemin de retour, que la page de connexion relit tel quel", () => {
    const path = "/missions/initiation?onglet=terminal";
    const url = new URL(loginPath(path), "http://localhost");
    expect(url.pathname).toBe("/connexion");
    expect(safeReturnPath(url.searchParams.get("retour"))).toBe(path);
  });
});
