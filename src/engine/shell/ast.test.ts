import { describe, expect, it } from "vitest";
import { literalText, type Script, type SimpleCommand } from "./ast";
import { parseScript } from "./parser";

const NEAR = (tok: string) => ({ ok: false, error: `bash: syntax error near unexpected token \`${tok}'` });
const EOF = { ok: false, error: "bash: syntax error: unexpected end of file" };

function script(text: string): Script {
  const r = parseScript(text);
  if (!r.ok) throw new Error(r.error);
  return r.script;
}

/** Mots de chaque commande simple, après suppression des guillemets. */
function argvs(text: string): string[][][] {
  return script(text).items.map((it) =>
    it.pipeline.commands.map((c) => {
      if (c.kind !== "simple") throw new Error("commande simple attendue");
      return c.words.map((w) => literalText(w) ?? "<dev>");
    }),
  );
}

function only(text: string): Extract<SimpleCommand, { kind: "simple" }> {
  const s = script(text);
  const c = s.items[0].pipeline.commands[0];
  if (c.kind !== "simple") throw new Error("commande simple attendue");
  return c;
}

const redirects = (text: string) =>
  only(text).redirects.map((r) => ({ fd: r.fd, op: r.op, target: literalText(r.target) }));

describe("parseScript", () => {
  it("liste : opérateurs dans l'ordre", () => {
    const s = script("a; b && c || d");
    expect(s.items.map((i) => i.op)).toEqual([null, ";", "&&", "||"]);
    expect(argvs("a; b && c || d")).toEqual([[["a"]], [["b"]], [["c"]], [["d"]]]);
  });

  it("tube et redirections dans l'ordre", () => {
    const s = script("cat x | grep y > out 2>&1");
    expect(s.items).toHaveLength(1);
    const cmds = s.items[0].pipeline.commands;
    expect(cmds).toHaveLength(2);
    expect(argvs("cat x | grep y > out 2>&1")).toEqual([[["cat", "x"], ["grep", "y"]]]);
    const grep = cmds[1];
    if (grep.kind !== "simple") throw new Error();
    expect(grep.redirects.map((r) => ({ fd: r.fd, op: r.op, target: literalText(r.target) }))).toEqual([
      { fd: 1, op: ">", target: "out" },
      { fd: 2, op: ">&", target: "1" },
    ]);
  });

  it("mots : guillemets et échappements", () => {
    expect(argvs(`echo "a b" 'c d' e\\ f`)).toEqual([[["echo", "a b", "c d", "e f"]]]);
    expect(argvs('echo "a\\"b" "c\\d" \'e\\f\' ""')).toEqual([[["echo", 'a"b', "c\\d", "e\\f", ""]]]);
    expect(argvs('echo "a | b > c" a\\;b')).toEqual([[["echo", "a | b > c", "a;b"]]]);
  });

  it("autres redirections", () => {
    expect(redirects("cat < in")).toEqual([{ fd: 0, op: "<", target: "in" }]);
    expect(redirects("cmd &> all")).toEqual([{ fd: "&", op: ">", target: "all" }]);
    expect(redirects("cmd &>> all")).toEqual([{ fd: "&", op: ">>", target: "all" }]);
    expect(redirects("cmd 2>> err")).toEqual([{ fd: 2, op: ">>", target: "err" }]);
    expect(redirects("cmd >| f >&2")).toEqual([
      { fd: 1, op: ">", target: "f" },
      { fd: 1, op: ">&", target: "2" },
    ]);
    expect(redirects("echo a2>f")).toEqual([{ fd: 1, op: ">", target: "f" }]);
    // Redirection seule (tronque le fichier) et redirection avant la commande.
    expect(only("> f")).toMatchObject({ words: [], redirects: [{ fd: 1, op: ">" }] });
    expect(argvs("2>/dev/null ls x")).toEqual([[["ls", "x"]]]);
  });

  it("affectations en tête de commande, puis mots ordinaires", () => {
    const c = only("A=1 B='x y' cmd C=2");
    expect(c.assignments.map((w) => w.raw)).toEqual(["A=1", "B='x y'"]);
    expect(c.words.map((w) => w.raw)).toEqual(["cmd", "C=2"]);
    expect(only("1A=2").assignments).toEqual([]);
  });

  it("lignes vides, commentaires, séparateurs finaux, retours à la ligne", () => {
    expect(script("")).toEqual({ kind: "list", items: [] });
    expect(script("   # rien")).toEqual({ kind: "list", items: [] });
    expect(script("a;").items).toHaveLength(1);
    expect(script("a\n\nb\n").items.map((i) => i.op)).toEqual([null, ";"]);
    expect(script("a &&\n b |\n c").items.map((i) => i.op)).toEqual([null, "&&"]);
  });

  it("erreurs de syntaxe de bash", () => {
    expect(parseScript('echo "x')).toEqual({ ok: false, error: "bash: unexpected EOF while looking for matching `\"'" });
    expect(parseScript("| a")).toEqual(NEAR("|"));
    expect(parseScript("a | | b")).toEqual(NEAR("|"));
    expect(parseScript("; a")).toEqual(NEAR(";"));
    expect(parseScript("a; ; b")).toEqual(NEAR(";"));
    expect(parseScript("a ;; b")).toEqual(NEAR(";;"));
    expect(parseScript("&& a")).toEqual(NEAR("&&"));
    expect(parseScript("a && || b")).toEqual(NEAR("||"));
    expect(parseScript("& a")).toEqual(NEAR("&"));
    expect(parseScript("a )")).toEqual(NEAR(")"));
    expect(parseScript("echo a(b")).toEqual(NEAR("("));
    expect(parseScript("echo >")).toEqual(NEAR("newline"));
    expect(parseScript("echo >>")).toEqual(NEAR("newline"));
    expect(parseScript("echo > | a")).toEqual(NEAR("|"));
    expect(parseScript("echo > ; a")).toEqual(NEAR(";"));
    expect(parseScript("a |")).toEqual(EOF);
    expect(parseScript("a &&")).toEqual(EOF);
    expect(parseScript("a ||")).toEqual(EOF);
  });

  it("tâches de fond, sous-shells, mots-clés et opérateurs non simulés", () => {
    const bg = { ok: false, error: "(CyberLab) les tâches de fond (&) ne sont pas simulées" };
    expect(parseScript("a &")).toEqual(bg);
    expect(parseScript("sleep 1 & ls")).toEqual(bg);
    expect(parseScript("(cd /tmp; ls)")).toEqual({ ok: false, error: "(CyberLab) les sous-shells « ( … ) » ne sont pas simulés." });
    for (const kw of ["while", "if", "case", "until", "function", "{", "!", "[["]) {
      expect(parseScript(`${kw} x`)).toEqual({ ok: false, error: `(CyberLab) le mot-clé « ${kw} » n'est pas simulé.` });
    }
    // Entre guillemets ou après la commande, ce n'est plus un mot-clé.
    expect(argvs(`"for" x; echo if`)).toEqual([[["for", "x"]], [["echo", "if"]]]);
    for (const op of ["<<", "<<<", "<&", "<>", "|&"]) {
      expect(parseScript(`a ${op} b`)).toEqual({ ok: false, error: `(CyberLab) l'opérateur « ${op} » n'est pas simulé.` });
    }
    expect(parseScript("a 3> f")).toEqual({ ok: false, error: "(CyberLab) les descripteurs de fichier autres que 0, 1 et 2 ne sont pas simulés." });
    expect(parseScript("a 2< f")).toEqual({ ok: false, error: "(CyberLab) l'opérateur « 2< » n'est pas simulé." });
    expect(parseScript("a 0> f")).toEqual({ ok: false, error: "(CyberLab) l'opérateur « 0> » n'est pas simulé." });
  });
});

describe("boucles for", () => {
  function loop(text: string) {
    const c = script(text).items[0].pipeline.commands[0];
    if (c.kind !== "for") throw new Error("boucle attendue");
    return c;
  }

  it("for NOM in MOTS; do LISTE; done", () => {
    const f = loop("for i in a 'b c' $X; do echo $i; ls; done");
    expect(f.name).toBe("i");
    expect(f.items?.map((w) => w.raw)).toEqual(["a", "'b c'", "$X"]);
    expect(f.body.items.map((i) => i.pipeline.commands.map((c) => (c.kind === "simple" ? c.words.map((w) => w.raw) : "for")))).toEqual([
      [["echo", "$i"]],
      [["ls"]],
    ]);
  });

  it("sans in : $@ ; retours à la ligne ; redirections et tube après done ; imbrication", () => {
    expect(loop("for x; do :; done").items).toBeNull();
    expect(loop("for x in 1 2\ndo\n echo $x\ndone").body.items).toHaveLength(1);
    const s = script("for x in 1; do echo $x; done > f | cat; echo fin");
    expect(s.items).toHaveLength(2);
    const [f, cat] = s.items[0].pipeline.commands;
    expect(f.kind === "for" && f.redirects.map((r) => r.target.raw)).toEqual(["f"]);
    expect(cat.kind).toBe("simple");
    const outer = loop("for a in 1; do for b in 2; do echo $a$b; done; done");
    expect(outer.body.items[0].pipeline.commands[0].kind).toBe("for");
  });

  it("erreurs de syntaxe", () => {
    expect(parseScript("for")).toEqual(NEAR("newline"));
    expect(parseScript("for i in 1 2; do echo $i")).toEqual(EOF);
    expect(parseScript("for i in 1 2; echo $i; done")).toEqual(NEAR("echo"));
    expect(parseScript("for i in 1; do done")).toEqual(NEAR("done"));
    expect(parseScript("for 1x in a; do :; done")).toEqual({ ok: false, error: "bash: `1x': not a valid identifier" });
    expect(parseScript("done")).toEqual(NEAR("done"));
    expect(parseScript("for i in 1; do :; done x")).toEqual(NEAR("x"));
  });
});
