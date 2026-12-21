/** Lignes qui éprouvent le shell lui-même : blancs, noms inconnus, guillemets, syntaxe pas encore portée. */
import { quoted, type LineGenerator } from "./quoting";

const BLANKS = ["", " ", "\t", "\u00a0", "\ufeff", "\u2003 ", "\r", "\u0085", "\u200b", "\n", " \n ", "\u000b", "\u2028"];
const UNKNOWN_NAMES = [
  "nmpa", "catt", "é", "🔑", "a b", "", "-", "--", "-n", "read", "shift", "return", "eval", "exec", "alias", "let", "declare", "jobs", "fg",
  "local", "break", "continue", "trap", "wait", "logout", "command", "builtin", "mapfile", "dirs", "pushd", "ulimit", "disown", "getopts",
  "hash", "[[", "]]", "in", "times", "enable", "bind", "suspend", "typeset", "readonly", "vim", "nano", "wget", "apt", "telnet",
  "cat\u00a0", "cat\r", "a=b", "CAT", "x{y}", "{}", "!=", "%1", "@",
];
/** Morceaux de la syntaxe portée. */
const PIECES = [
  "a", "cat", "é", "🔑", "'", "'", '"', '"', "\\", "\\\\", " ", "  ", "\t", "=", "{", "}", ",", ".", "-", "!", "$", "$ ", '"$"', "%", "@", "^", "/",
  "\r", "\u00a0", "\ufeff", "\u0085", "\u2028", "\u0000", "\\ ", "\\'", "'a b'", '"a b"', '"\\x"', '\\"', "1", ":", "+", "'!'", "\\!", "!=", "! ",
];
const UNPORTED_PIECES = [
  "|", ">", "<", ";", "&", "&&", "(", ")", "`", "$X", "${X}", "$(a)", "$?", "$HOME", "*", "?", "[", "]", "~", "#", "{a,b}", "{1..3}", "..", "2>",
  "A=1", "!!", "!a", "^", "\n", "$'a'", '$"a"', "mission.txt", "w.txt", "!", "[!a]", "${!X}", "$!", '"${', "}", "'$X'", "\\$X", "\\*", '"*"',
  '"~"', "a~", "a#", "+=", "b", " ", " ", " ",
];
const STARTS = ["cat ", "cat ", "", "submit ", "hint ", "nmap ", "ls ", "for ", "if ", "/bin/cat ", "A=1 cat ", "! cat ", "{ cat ", "[[ ", "man "];

export const blankLine: LineGenerator = (random) => random.pick(BLANKS);

export const unknownCommandLine: LineGenerator = (random) => quoted(random, random.pick(UNKNOWN_NAMES)) + random.pick(["", " a", " --help", " 'x y'"]);

export const quotingLine: LineGenerator = (random) =>
  random.pick(["cat ", "cat ", "", "submit "]) + random.list(1, 9, () => random.pick(PIECES)).join("");

/** Syntaxe complète : le moteur Rust peut refuser la ligne, jamais lui donner un autre résultat. */
export const anySyntaxLine: LineGenerator = (random) =>
  random.pick(STARTS) + random.list(1, 6, () => random.pick([...PIECES, ...UNPORTED_PIECES])).join("");
