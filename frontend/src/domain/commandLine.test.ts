import { describe, expect, it } from "vitest";
import { limitCommandLine } from "./commandLine";
import { MAX_LINE_LENGTH } from "./generated";

describe("limitCommandLine", () => {
  it("laisse une ligne de 500 unités, coupe la 501e", () => {
    expect(limitCommandLine("a".repeat(500)).text).toHaveLength(MAX_LINE_LENGTH);
    expect(limitCommandLine("a".repeat(501)).text).toBe("a".repeat(500));
  });

  it.each([
    ["emoji simple", "🔑"],
    ["emoji composé", "👩‍💻"],
    ["drapeau", "🇫🇷"],
    ["lettre et accent séparés", "e\u0301"],
  ])("ne coupe pas un caractère en deux (%s)", (_name, character) => {
    const start = "a".repeat(499);
    expect(limitCommandLine(start + character).text).toBe(start);
    const fits = "a".repeat(500 - character.length) + character;
    expect(limitCommandLine(fits + "b").text).toBe(fits);
  });

  it("au milieu d'une ligne pleine, retire la saisie et garde la fin", () => {
    const line = "a".repeat(250) + "XY" + "b".repeat(250);
    expect(limitCommandLine(line, 252)).toEqual({ text: "a".repeat(250) + "b".repeat(250), caret: 250 });
  });
});
