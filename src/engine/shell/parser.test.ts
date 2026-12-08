import { describe, expect, it } from "vitest";
import { parseLine } from "./parser";

const PIPE_ERR = "bash: syntax error near unexpected token `|'";
const NL_ERR = "bash: syntax error near unexpected token `newline'";

describe("parseLine", () => {
  it("découpe une commande simple", () => {
    expect(parseLine("ls -la /etc")).toEqual({ ok: true, pipeline: [["ls", "-la", "/etc"]] });
  });
  it("gère guillemets et échappements", () => {
    expect(parseLine("echo \"a b\" 'c d' e\\ f")).toEqual({
      ok: true,
      pipeline: [["echo", "a b", "c d", "e f"]],
    });
  });
  it("échappe seulement certains caractères entre guillemets doubles", () => {
    expect(parseLine('echo "a\\"b" "c\\d" \'e\\f\'')).toEqual({
      ok: true,
      pipeline: [["echo", 'a"b', "c\\d", "e\\f"]],
    });
  });
  it("garde une chaîne vide entre guillemets", () => {
    expect(parseLine('echo ""')).toEqual({ ok: true, pipeline: [["echo", ""]] });
  });
  it("gère les pipes", () => {
    const r = parseLine("cat f | grep x | head -n 2");
    expect(r).toEqual({
      ok: true,
      pipeline: [["cat", "f"], ["grep", "x"], ["head", "-n", "2"]],
    });
    expect(parseLine("echo a|grep a")).toEqual({
      ok: true,
      pipeline: [["echo", "a"], ["grep", "a"]],
    });
  });
  it("ignore les opérateurs entre guillemets", () => {
    expect(parseLine('echo "a | b > c"')).toEqual({ ok: true, pipeline: [["echo", "a | b > c"]] });
  });
  it("gère les redirections", () => {
    expect(parseLine("echo hi > out.txt")).toEqual({
      ok: true,
      pipeline: [["echo", "hi"]],
      redirect: { path: "out.txt", append: false },
    });
    expect(parseLine("echo hi >> out.txt")).toEqual({
      ok: true,
      pipeline: [["echo", "hi"]],
      redirect: { path: "out.txt", append: true },
    });
    expect(parseLine("echo hi>out.txt")).toMatchObject({ redirect: { path: "out.txt" } });
  });
  it("ligne vide", () => {
    expect(parseLine("   ")).toEqual({ ok: true, pipeline: [] });
    expect(parseLine("")).toEqual({ ok: true, pipeline: [] });
  });
  it("guillemet non fermé", () => {
    expect(parseLine('echo "abc')).toEqual({
      ok: false,
      error: "bash: unexpected EOF while looking for matching `\"'",
    });
    expect(parseLine("echo 'abc")).toEqual({
      ok: false,
      error: "bash: unexpected EOF while looking for matching `''",
    });
  });
  it("erreurs de pipe", () => {
    expect(parseLine("ls |")).toEqual({ ok: false, error: PIPE_ERR });
    expect(parseLine("| ls")).toEqual({ ok: false, error: PIPE_ERR });
    expect(parseLine("a | | b")).toEqual({ ok: false, error: PIPE_ERR });
    expect(parseLine("echo a > f | b")).toEqual({ ok: false, error: PIPE_ERR });
  });
  it("redirection sans cible", () => {
    expect(parseLine("echo >")).toEqual({ ok: false, error: NL_ERR });
    expect(parseLine("echo >>")).toEqual({ ok: false, error: NL_ERR });
  });
  it("refuse les opérateurs non simulés avec un message explicite", () => {
    const op = (o: string) => ({
      ok: false,
      error: `(CyberLab) l'opérateur « ${o} » n'est pas simulé : tape les commandes une par une.`,
    });
    expect(parseLine("cd /tmp && ls")).toEqual(op("&&"));
    expect(parseLine("ls; pwd")).toEqual(op(";"));
    expect(parseLine("sleep 1 &")).toEqual(op("&"));
    expect(parseLine("ls || x")).toEqual(op("||"));
    expect(parseLine("cat < mission.txt")).toEqual(op("<"));
    expect(parseLine("echo `id`")).toEqual(op("`"));
    expect(parseLine("echo hi 2>/dev/null")).toEqual(op("2>"));
    expect(parseLine("echo $HOME")).toEqual({
      ok: false,
      error: "(CyberLab) les variables et substitutions « $ » ne sont pas simulées.",
    });
  });
  it("garde ces caractères littéraux entre guillemets ou échappés", () => {
    expect(parseLine('echo "a;b" "x && y" \'$HOME\' "<z>" "`"')).toEqual({
      ok: true,
      pipeline: [["echo", "a;b", "x && y", "$HOME", "<z>", "`"]],
    });
    expect(parseLine("echo a\\;b")).toEqual({ ok: true, pipeline: [["echo", "a;b"]] });
  });
  it("un chiffre ordinaire avant > reste un argument", () => {
    expect(parseLine("echo a2>f")).toMatchObject({ ok: true, pipeline: [["echo", "a2"]], redirect: { path: "f" } });
    expect(parseLine("echo 2 > f")).toMatchObject({ ok: true, pipeline: [["echo", "2"]] });
  });
});
