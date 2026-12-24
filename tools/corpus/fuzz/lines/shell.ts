/**
 * Lignes écrites avec toute la syntaxe du shell et les commandes portées à l'étape 2 : listes, tubes, redirections,
 * variables, substitutions, accolades, motifs, boucles, scripts de `bash -c`. Chaque forme peut en contenir d'autres.
 */
import type { Random } from "../random";
import type { LineGenerator } from "./quoting";

/** Un emoji compte pour deux dans une largeur de `printf` (`DIVERGENCES.md`) : ces mots n'en ont pas. */
const PLAIN_WORDS = ["a", "b", "x", "été", "é", "1", "2", "007", "-1", "''", "'a b'", '"a  b"', "a\\ b", "0x1F", "a.b.c", "/tmp/x", "=", "abc", "12abc"];
const WORDS = [...PLAIN_WORDS, "🔑", "'*'", '"$X"', "$'a\\tb'", "$'\\x41\\n'", "a#b", "\\$X", "-n", "-e", "--", "]", "!", "{", "}", "a=b", "'$X'"];
const NAMES = ["X", "Y", "Z", "HOME", "N", "PWD", "RANDOM"];
const FILES = ["f", "g", "/tmp/f", "/dev/null", "absent", "d/x", "'a b'", "~/f", "$X", "/etc/x", ".", "./f", "vide", "mission.txt"];
const PATTERNS = ["*", "?", "a*", "*b", "[a-c]", "[!a]*", "?*", "*.?", "[é-ü]", "é", "", "/*", "*/", "[[:digit:]]*", '"*"', "$Y"];
const GLOBS = ["*", "*.txt", "?", "[a-m]*", "[!a-m]*", "/tmp/*", "*/", ".*", "x*y", "/*", "~/*", "m*n.t?t", "[é-ü]*"];
const NUMBERS = ["1", "2", "X", "N", "nope", "010", "0x1f", "-3", "(1+2)", "$X", "7"];
const OPERATORS = ["+", "-", "*", "/", "%", "**", "<<", ">>", "<", ">", "==", "!=", "&&", "||", "&", "|", "^", ",", " ? 1 : "];
const TESTS = [
  "-f f", "-d /tmp", "-e absent", "-s f", "-z $X", '-z "$X"', "-n a", "a = a", "a != b", "1 -lt 2", "$X -eq 1", "! -e f", "a -a b", "'' -o b",
  "\\( a \\)", "-r /etc/x", "-w /etc", "-x /tmp", "", "a b", "-L f", "f -nt g", "f -ef f", "! a -a ! b", "-O f",
];
const FORMATS = [
  "'%s\\n'", "'%d|'", "'%5s|%-5s|\\n'", "'%05d %x\\n'", "'%.2f\\n'", "'%c%c\\n'", "'%b\\n'", "'%%\\n'", "a", "'%q'", "'%*s\\n'", "'%.1s\\n'",
  "'%o %u\\n'", "'%e %g\\n'", "'\\t%s\\101\\n'",
];

/** Formes encore permises les unes dans les autres : borne la longueur de la ligne. */
type Depth = number;

function parameter(random: Random, depth: Depth): string {
  const name = random.pick(NAMES);
  return random.pick([
    () => `$${name}`,
    () => `\${${name}}`,
    () => `\${#${name}}`,
    () => `\${${name}:-${word(random, depth - 1)}}`,
    () => `\${${name}${random.pick(["-", "+", ":+", ":=", "=", "?", ":?"])}${random.pick(PLAIN_WORDS)}}`,
    () => `\${${name}${random.pick(["#", "##", "%", "%%"])}${random.pick(PATTERNS)}}`,
    () => random.pick(["$?", "$#", "$@", '"$@"', "$*", "$0", "$1", "$-", "$!", "$"]),
    () => `\${${name}${random.pick(["/a/b", ":1", "^", ",,", "@Q", " x"])}}`,
  ])();
}

function arithmetic(random: Random): string {
  const others = random.list(0, 3, () => random.pick(OPERATORS) + random.pick(NUMBERS));
  return `$((${random.pick(NUMBERS)}${others.join("")}${random.oneIn(20) ? "+" : ""}))`;
}

function word(random: Random, depth: Depth): string {
  if (depth <= 0) return random.pick(WORDS);
  const inner = () => word(random, depth - 1);
  return random
    .weighted([
      { weight: 10, make: () => random.pick(WORDS) },
      { weight: 5, make: () => parameter(random, depth) },
      { weight: 3, make: () => `"${parameter(random, 0)}${random.pick(["", " a", "é"])}"` },
      { weight: 2, make: () => `$(${commandList(random, depth - 1)})` },
      { weight: 1, make: () => `"$(${command(random, depth - 1)})"` },
      { weight: 1, make: () => `\`${random.pick(["echo a", "pwd", "whoami", "false", "echo $X"])}\`` },
      { weight: 2, make: () => arithmetic(random) },
      { weight: 2, make: () => `{${inner()},${inner()}}` },
      { weight: 1, make: () => random.pick(["{1..3}", "{c..a}", "{01..3}", "{1..9..4}", "{a,b}{1,2}", "{}", "{a}", "{1..}"]) },
      { weight: 2, make: () => random.pick(GLOBS) },
      { weight: 1, make: () => random.pick(["~", "~/x", "~root", "~nul", "a~", "~+"]) },
      { weight: 3, make: () => inner() + inner() },
    ])
    .make();
}

const words = (random: Random, min: number, max: number, depth: Depth) => random.list(min, max, () => word(random, depth)).join(" ");

/** Commandes portées et leurs arguments. */
const COMMANDS: readonly { weight: number; make: (random: Random, depth: Depth) => string }[] = [
  { weight: 20, make: (random, depth) => `echo ${random.oneIn(5) ? random.pick(["-n ", "-e ", "-E ", "-ne ", "-- "]) : ""}${words(random, 0, 3, depth)}` },
  { weight: 8, make: (random) => `printf ${random.pick(FORMATS)} ${random.list(0, 3, () => random.pick(PLAIN_WORDS)).join(" ")}` },
  { weight: 8, make: (random) => `cat ${random.list(0, 2, () => random.pick([...FILES, "-n", "-"])).join(" ")}` },
  { weight: 6, make: (random) => random.pick([`test ${random.pick(TESTS)}`, `[ ${random.pick(TESTS)} ]`, `[ ${random.pick(TESTS)}`]) },
  { weight: 8, make: (random, depth) => `${random.pick(NAMES)}${random.pick(["=", "=", "=", "+="])}${random.oneIn(6) ? "" : word(random, depth)}` },
  { weight: 3, make: (random, depth) => `${random.pick(NAMES)}=${word(random, 0)} ${depth <= 0 || random.oneIn(3) ? "env" : command(random, depth - 1)}` },
  { weight: 4, make: (random) => `export ${random.pick(["", "-p", "X", "Y=1", "Z+=a", "1a", "N=$X", "-x"])}` },
  { weight: 3, make: (random) => `unset ${random.pick(["X", "Y Z", "1a", "HOME", "-v N", "-f"])}` },
  { weight: 5, make: (random) => `cd ${random.pick(["", "/tmp", "-", "..", "/nope", "~", "$X", "/etc", "mission.txt", "a b"])}` },
  {
    weight: 10,
    make: (random) =>
      random.pick(["pwd", "whoami", "id", "true", "false", ":", "env", "set", "umask", "id -un", "history 2", "clear", "pwd -P", "umask 077", "umask -S", "umask u=rx", "id nul"]),
  },
  { weight: 3, make: (random) => `${random.pick(["type", "type -t", "type -a", "which", "which -a"])} ${random.pick(["cat", "cd", "for", "nul", "echo", "outil", "[", "./f", "''"])}` },
  { weight: 2, make: (random) => `exit ${random.pick(["", "3", "abc", "256", "1 2"])}` },
  { weight: 2, make: (random) => random.pick(["nul", "./absent", "/bin/echo a", "/usr/bin/cat f", "/tmp", "''", "$X", "shift", "read x"]) },
  {
    weight: 4,
    make: (random, depth) => {
      const script = commandList(random, Math.min(depth - 1, 1)).replaceAll("'", "");
      return `${random.pick(["bash", "sh"])} -c '${script}' ${random.pick(["", "zero", "zero un deux"])}`;
    },
  },
  { weight: 3, make: (random) => random.pick(["bash f", "source f", ". ./f a", "bash < f", "cat f | bash", "sh f 1 2", "./f", "bash", "bash -x f", "source"]) },
];

const REDIRECTIONS = [">", ">", ">>", "<", "2>", "2>>", "&>", ">&", ">|", "&>>"];
const FIXED_REDIRECTIONS = ["2>&1", ">&2", "1>&2", "2>/dev/null", "< /dev/null", "> /dev/stderr"];

const redirection = (random: Random): string =>
  random.oneIn(5) ? random.pick(FIXED_REDIRECTIONS) : random.pick(REDIRECTIONS) + random.pick(["", " "]) + random.pick(FILES);

function command(random: Random, depth: Depth): string {
  const simple = random.weighted(COMMANDS).make(random, depth);
  return random.oneIn(4) ? `${simple} ${random.list(1, 2, () => redirection(random)).join(" ")}` : simple;
}

function loop(random: Random, depth: Depth): string {
  const items = random.pick([() => ` in ${words(random, 0, 3, depth - 1)}`, () => " in {1..3}", () => ""])();
  const redirected = random.oneIn(4) ? ` ${redirection(random)}` : "";
  return `for ${random.pick(["i", "X", "N"])}${items}; do ${commandList(random, depth - 1)}; done${redirected}`;
}

function pipeline(random: Random, depth: Depth): string {
  const one = () => (depth > 0 && random.oneIn(8) ? loop(random, depth) : command(random, depth));
  return random.oneIn(4) ? random.list(2, 3, one).join(" | ") : one();
}

/** Une à trois commandes reliées par `;`, `&&` ou `||`. */
export function commandList(random: Random, depth: Depth): string {
  const [first, ...others] = random.list(1, 3, () => pipeline(random, depth));
  return first + others.map((next) => random.pick(["; ", "; ", " && ", " || "]) + next).join("");
}

/** Fins de ligne inachevées ou mal formées. */
const ENDINGS = [" |", " &&", " &", " )", " '", ' "', " $(", "; done", " # fin", ";;", " <<< a"];
/** Comme `MAX_COMMAND_LENGTH` : le champ de saisie n'accepte rien de plus long. */
const MAX_LINE = 500;

export const shellLine: LineGenerator = (random) => {
  const line = commandList(random, 2) + (random.oneIn(30) ? random.pick(ENDINGS) : "");
  return line.length <= MAX_LINE ? line : commandList(random, 0);
};
