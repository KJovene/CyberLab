import { describe, expect, it } from "vitest";
import { isValidUsername, safeReturnPath } from "./auth-rules";

describe("safeReturnPath", () => {
  it.each([
    ["/", "/"],
    ["/missions/initiation", "/missions/initiation"],
    ["/missions/initiation?onglet=terminal#x", "/missions/initiation?onglet=terminal#x"],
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
  ])("remplace %j par /", (input) => {
    expect(safeReturnPath(input as never)).toBe("/");
  });
});

describe("isValidUsername", () => {
  it.each(["neo", "Neo_42", "a-b", "x".repeat(24)])("accepte %j", (u) => expect(isValidUsername(u)).toBe(true));
  it.each(["a", "ab", "nom avec espace", "x".repeat(25), "é-accent", "neo.42"])("refuse %j", (u) =>
    expect(isValidUsername(u)).toBe(false),
  );
});
