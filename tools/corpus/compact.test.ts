import { describe, expect, it } from "vitest";
import { fnv1a32, MAX_EVENTS_LISTED, MAX_TEXT_BYTES, shortList, shortOutput, shortText } from "./compact";
import { canonical } from "./json";

describe("forme courte des gros résultats", () => {
  it("empreinte FNV-1a de 32 bits (valeurs publiées)", () => {
    const hash = (text: string) => fnv1a32(Buffer.from(text));
    expect([hash(""), hash("a"), hash("foobar")]).toEqual(["811c9dc5", "e40c292c", "bf9cf968"]);
  });

  it("texte : gardé jusqu'à la limite, en octets ; au-delà, taille, empreinte et bords sans caractère coupé", () => {
    const longest = "x".repeat(MAX_TEXT_BYTES);
    expect(shortText(longest)).toBe(longest);
    expect(shortText("🔑".repeat(3000))).toEqual({ bytes: 12_000, fnv1a32: "422ba1a5", start: "🔑".repeat(100), end: "🔑".repeat(100) });
  });

  it("sortie : chaque texte, à toute profondeur ; le reste est intact", () => {
    const long = "x".repeat(MAX_TEXT_BYTES + 1);
    const output = { stdout: long, exitCode: 0, clear: false, chunks: [{ stream: "stdout", text: long }] };
    expect(shortOutput(output)).toEqual({ stdout: shortText(long), exitCode: 0, clear: false, chunks: [{ stream: "stdout", text: shortText(long) }] });
    expect(shortOutput(null)).toBeNull();
  });

  it("liste : exemple du README (accents, emoji et caractères de contrôle)", () => {
    const text = [{ text: "é\u0001🔑", at: 1 }, { text: 'a\n"/', at: 2 }].map((item) => `${canonical(item)}\n`).join("");
    expect(text).toBe('{"at":1,"text":"é\\u0001🔑"}\n{"at":2,"text":"a\\n\\"/"}\n');
    expect(fnv1a32(Buffer.from(text))).toBe("07e3f304");
  });

  it("liste : l'ordre des clés d'un élément ne change pas l'empreinte, l'ordre des éléments si", () => {
    const items = Array.from({ length: MAX_EVENTS_LISTED + 1 }, (_, k) => ({ type: "x", at: k }));
    expect(shortList(items.slice(1))).toHaveLength(MAX_EVENTS_LISTED);
    const short = shortList(items);
    expect(short).toMatchObject({ count: 201, first: [{ at: 0 }, { at: 1 }, { at: 2 }], last: [{ at: 198 }, { at: 199 }, { at: 200 }] });
    expect(shortList(items.map(({ type, at }) => ({ at, type })))).toMatchObject({ fnv1a32: (short as { fnv1a32: string }).fnv1a32 });
    expect((shortList([...items].reverse()) as { fnv1a32: string }).fnv1a32).not.toBe((short as { fnv1a32: string }).fnv1a32);
  });
});
