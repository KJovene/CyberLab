import { describe, expect, it } from "vitest";
import { lex, type Token } from "./lexer";

function tokens(text: string): Token[] {
  const r = lex(text);
  if (!r.ok) throw new Error(r.error);
  return r.tokens;
}

/** Forme courte : mots par leur texte brut, opérateurs et redirections par leur symbole. */
function shape(text: string): string[] {
  return tokens(text).map((t) =>
    t.kind === "word" ? `w:${t.word.raw}` : t.kind === "op" ? `op:${t.op === "\n" ? "\\n" : t.op}` : `r:${t.fd ?? ""}${t.op}`,
  );
}

describe("lex", () => {
  it("opérateurs de liste et de tube", () => {
    expect(shape("a; b && c || d")).toEqual(["w:a", "op:;", "w:b", "op:&&", "w:c", "op:||", "w:d"]);
    expect(shape("a|b|&c&")).toEqual(["w:a", "op:|", "w:b", "op:|&", "w:c", "op:&"]);
    expect(shape("a;;b\nc")).toEqual(["w:a", "op:;;", "w:b", "op:\\n", "w:c"]);
    expect(shape("(a)")).toEqual(["op:(", "w:a", "op:)"]);
  });

  it("redirections et numéros de descripteur collés", () => {
    expect(shape("cat x | grep y > out 2>&1")).toEqual(["w:cat", "w:x", "op:|", "w:grep", "w:y", "r:>", "w:out", "r:2>&", "w:1"]);
    expect(shape("cmd &> all")).toEqual(["w:cmd", "r:&>", "w:all"]);
    expect(shape("cmd &>> all")).toEqual(["w:cmd", "r:&>>", "w:all"]);
    expect(shape("cmd 2>> err")).toEqual(["w:cmd", "r:2>>", "w:err"]);
    expect(shape("cat < in")).toEqual(["w:cat", "r:<", "w:in"]);
    expect(shape("a >| f <> g <& h << EOF <<< x")).toEqual(["w:a", "r:>|", "w:f", "r:<>", "w:g", "r:<&", "w:h", "r:<<", "w:EOF", "r:<<<", "w:x"]);
    // Un chiffre n'est un descripteur que s'il forme tout le mot, sans guillemets, collé à l'opérateur.
    expect(shape("echo a2>f")).toEqual(["w:echo", "w:a2", "r:>", "w:f"]);
    expect(shape("echo 2 > f")).toEqual(["w:echo", "w:2", "r:>", "w:f"]);
    expect(shape('echo "2">f')).toEqual(["w:echo", 'w:"2"', "r:>", "w:f"]);
  });

  it("mots : guillemets, échappements et texte brut", () => {
    expect(shape(`echo "a b" 'c d' e\\ f`)).toEqual(["w:echo", 'w:"a b"', "w:'c d'", "w:e\\ f"]);
    const [word] = tokens(`x"a b"'c'\\d`);
    expect(word).toEqual({
      kind: "word",
      line: 1,
      word: {
        raw: `x"a b"'c'\\d`,
        segments: [
          { kind: "literal", text: "x" },
          { kind: "double", parts: [{ kind: "literal", text: "a b" }] },
          { kind: "single", text: "c" },
          { kind: "escaped", text: "d" },
        ],
      },
    });
  });

  it("guillemets doubles : seuls \\ \" $ ` sont échappables", () => {
    const [, w] = tokens(`echo "a\\"b\\c\\$"`);
    expect(w).toMatchObject({ word: { segments: [{ kind: "double", parts: [{ kind: "literal", text: 'a"b\\c$' }] }] } });
  });

  it("garde l'information des développements pour l'étape suivante", () => {
    const [, w] = tokens('echo $HOME${USER}x"$1 $(id -u) `whoami`"$?$(echo "(a)")$');
    expect(w).toMatchObject({
      word: {
        segments: [
          { kind: "param", name: "HOME", braced: false },
          { kind: "param", name: "USER", braced: true },
          { kind: "literal", text: "x" },
          {
            kind: "double",
            parts: [
              { kind: "param", name: "1", braced: false },
              { kind: "literal", text: " " },
              { kind: "subst", source: "id -u", backtick: false },
              { kind: "literal", text: " " },
              { kind: "subst", source: "whoami", backtick: true },
            ],
          },
          { kind: "param", name: "?", braced: false },
          { kind: "subst", source: 'echo "(a)"', backtick: false },
          { kind: "literal", text: "$" },
        ],
      },
    });
  });

  it("opérateurs littéraux entre guillemets ou échappés", () => {
    expect(shape(`echo "a;b" 'x && y' a\\;b "<z>"`)).toEqual(["w:echo", 'w:"a;b"', "w:'x && y'", "w:a\\;b", 'w:"<z>"']);
  });

  it("commentaires et continuation de ligne", () => {
    expect(shape("echo a # commentaire ; rm x\necho b#c")).toEqual(["w:echo", "w:a", "op:\\n", "w:echo", "w:b#c"]);
    expect(shape("echo a \\\n b")).toEqual(["w:echo", "w:a", "w:b"]);
  });

  it("erreurs de fin de texte inattendue", () => {
    const fail = (error: string) => expect.objectContaining({ ok: false, error });
    expect(lex('echo "x')).toEqual(fail("bash: unexpected EOF while looking for matching `\"'"));
    expect(lex("echo 'x")).toEqual(fail("bash: unexpected EOF while looking for matching `''"));
    expect(lex("echo `x")).toEqual(fail("bash: unexpected EOF while looking for matching ``'"));
    expect(lex("echo $(x")).toEqual(fail("bash: unexpected EOF while looking for matching `)'"));
    expect(lex("echo ${x")).toEqual(fail("bash: unexpected EOF while looking for matching `}'"));
  });

  it("numéros de ligne des jetons ; en cas d'erreur, jetons complets d'avant et ligne du mot fautif", () => {
    const r = lex('a b\n# commentaire\nc \\\n d; e\n"x');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.tokens.map((t) => `${t.kind === "word" ? t.word.raw : t.kind === "op" ? (t.op === "\n" ? "NL" : t.op) : t.op}@${t.line}`)).toEqual([
      "a@1",
      "b@1",
      "NL@1",
      "NL@2",
      "c@3",
      "d@4",
      ";@4",
      "e@4",
      "NL@4",
    ]);
    expect(r.line).toBe(5);
  });
});
