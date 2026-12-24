// Mesure à la main, hors des suites : chaque endroit du moteur qui traite un texte ou un nombre choisi par le joueur,
// avec plusieurs contenus et plusieurs tailles. Une commande est répétée 10 000 fois dans un script ; une ligne suspecte
// dure trop pour le travail compté, ou s'arrête faute de travail bien avant une seconde.
//   node crates/engine-wasm/tests/support/measure.mjs [filtre] [tailles] [processus] [dossier du module]
// Les durées ne se comparent aux seuils qu'avec un seul processus, sur un ordinateur au repos.
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const [, , filter = "", sizes = "524288,32768,2048", workers = "1", folder] = process.argv;
const MODULE = folder ? pathToFileURL(`${folder}/`) : new URL("../../../../../frontend/src/infrastructure/wasm/", import.meta.url);
/** Au-delà, la mesure est abandonnée. */
const GIVEN_UP = 8_000;
const WORK = "plus de 100000 fichiers parcourus";

/** Idéogrammes différents, dans le désordre. */
const IDEOGRAMS = [...Array(400)].map((_, rank) => String.fromCodePoint(0x4e00 + ((rank * 7_919) % 20_000))).join("");
/** Début, morceau répété, fin. */
const TEXTS = {
  zéros: ["", "0", ""], uns: ["", "1", ""], "octal puis 9": ["0", "1", "9"], "1 puis x": ["", "1", "x"], hexa: ["0x", "a1", ""], "hexa puis g": ["0x", "a", "g"],
  "0,111": [".", "1", ""], "1e111": ["1e", "1", ""], "-111": ["-", "1", ""], "blancs puis 1": ["", " ", "1"], "1 puis blancs": ["1", " ", ""], ports: ["", "1,", "1"],
  "9 9": ["", "9 ", ""],
  lettres: ["", "a", ""], s: ["", "s", ""], é: ["", "é", ""], "€": ["", "€", ""], emoji: ["", "😀", ""], mots: ["", "a ", ""], lignes: ["", "a\n", ""],
  "fins de ligne": ["", "\n", ""],
  deux_points: ["", ":", ""], tildes: ["", "~:", ""], "/": ["", "/", ""], "./": ["", "./", ""], "a/": ["", "a/", ""], "a/x": ["", "a/", "x"], "../": ["", "../", ""],
  points: ["", ".", ""], cachés: ["", ".a ", ""],
  "[": ["", "[", ""], classes: ["", "[[:cntrl:]]", ""], "*": ["", "*", ""], "?a": ["", "?a", ""], guillemets: ["", "\"", ""], apostrophes: ["", "'", ""], "\\": ["", "\\", ""],
  "\\n": ["", "\\n", ""], "\\061": ["", "\\061", ""],
  "\\101": ["", "\\101", ""], "\\0": ["", "\\0", ""], "\\x4": ["", "\\x4", ""], "\\q": ["", "\\q", ""], "\\ué": ["", "\\ué", ""], "a\\n": ["", "a\\n", ""],
  "é\\n": ["", "é\\n", ""], "a…\\n": ["", "aaaaaaaaaaaaaaaaaaaa\\n", ""],
  "é mots": ["", "é ", ""], "0 mots": ["", "0 ", ""], "0x1 mots": ["", "0x1 ", ""], "* mots": ["", "a* ", ""], "-a mots": ["", "-a ", ""], "x=1 mots": ["", "x=1 ", ""],
  tabulations: ["", "a\t", ""], espaces: ["", " ", ""], "noms/": ["", "abcdefgh/", ""], "a:": ["", "a:", ""], "1-2,": ["", "1-2,", ""], "[a]": ["", "[a]", ""], "]": ["", "]", ""],
  "!": ["", "!", ""], "~/": ["", "~/", ""], contrôle: ["", "\u0001", ""],
  "%": ["", "%", ""], "%d": ["", "%d", ""], $: ["", "$", ""], "{": ["", "{", ""], "+,": ["", "+,", ""], "u=,": ["", "u=,", ""], "u=r,": ["", "u=r,", ""], "=": ["", "=", ""],
  "+1": ["1", "+1", ""], "a=": ["", "a=", ""], "a=1": ["a=", "1", ""], "-a": ["-", "a", ""], "http://": ["http://localhost/", "a/", ""],
  "http://?": ["http://localhost/?", "é%", ""], "%41": ["", "%41", ""], "a&": ["", "a&", ""],
  "bash: ": ["", "bash: ", ""], "bash:": ["", "bash:", ""], "bash: \\n": ["", "bash: \n", ""], "(CyberLab)": ["(CyberLab) ", "a", ""],
  "blanc puis 1": [" ", "1", ""], "blanc puis 0x": [" 0x", "a", ""], "blanc puis ,1": [" .", "1", ""], "demi-valeurs": ["", "1.2345000000000000451097176e-300 ", ""],
  "noms de 16 lettres/": ["", "aaaaaaaaaaaaaaaa/", ""], "longs noms/../": ["", `${"a".repeat(62)}/../`, ""], "seize lettres\\n": ["", "aaaaaaaaaaaaaaaa\\n", ""],
  "é×9\\n": ["", "ééééééééé\\n", ""],
  "%é": ["", "%é", ""], idéogrammes: ["", IDEOGRAMS, ""],
};
const COMMANDS = ["cat", "echo", "echo -e", "test", "[", "cd", "export", "unset", "env", "umask", "umask -S", "history", "type", "which", "whoami", "id", "kill", "kill -9",
  "kill -l", "kill -s", "ps", "ps -C", "ps -p", "ps -u", "ps -o", "ps -t", "su", "su -c", "su root -c", "sudo", "sudo -u", "sudo -l", "sudo echo", "nmap", "nmap -p", "curl",
"curl -H", "curl -d", "curl -X", "curl -o", "curl localhost", "pwd", "set", "set -o", "clear", "submit", "hint", "source", "bash", "true", "bash -c :", "exit", "nope"];
const PLACES = [
  ': "$T"', ": $T", ": a$T", ': "$T$T"', "X=$T", 'X="$T"', "X=a$T", "T=$T", "X=$T; : $X", "X=$T; Y=$X; X=$Y", "X=; X+=$T; X+=$T", "X=$T :", ": ${#T}", ": ${T#0}", ": ${T%0}",
  ": ${T#*z}", ": ${T%%z*}", ": ${T##*a}", ": ${T%[!a]*}", ': ${T%"$T"}', ": ${T#$T}", ": ${Y:-$T}", 'X=; : ${X:=$T}', ": $((T))", ": $(($T))", "for x in $T; do :; done",
  'for x in "$T"; do :; done', ': $(echo "$T")', 'X=$(echo "$T")', "X=$(echo $T)", ": /$T", ": [$T]*", ": [$T]* [$T]*", ": /tmp/[$T]*", ": $T*", ": /tmp/$T/*", ': {a,b}"$T"',
  ": {a,b}$T", ": {1..$T}", "set -- $T",
  ': > "$T"', ': < "$T"', ': 2>> "$T"', 'echo "$T" > f', 'echo "$T" >&2', 'echo "$T" | cat', 'echo "$T" | cat | cat', 'echo "$T" | true', 'cat "$T" 2>&1 | cat', '"$T"', "$T",
  './"$T"', 'bash -c "$T"', `bash -c 'cat "$T"' "$T"`, 'echo "$T" | bash', "$T :",
  ...["%d", "%x", "%u", "%s", "%b", "%c", "%f", "%e", "%g", "%.3s", "%9d", "%*d", "%.*f"].map((directive) => `printf '${directive}' "$T" 1`),
  'printf "%${T}d" 1', 'printf "%.${T}s" 1', 'printf "$T"', 'printf "$T" 1 2', 'printf "%s\\n" $T',
  ...["%d", "%5.3d", "%f", "%.40e", "%g", "%5.3s"].map((directive) => `printf '${directive}' $T`), "echo $T",
  ...["-eq 1", "= \"$T\"", "\\< \"$T\"", "-a 1", "-nt x", "!= x"].map((rest) => `test "$T" ${rest}`), 'test -f "$T"', 'test -n "$T"', 'test ! "$T"', "test $T",
  ...['"10.10.0.10/$T"', '"10.10.0.10/?$T"', '"10.10.0.10/#$T"', '"a$T/"', '"a$T://x"', '-d "$T" 10.10.0.10', '-X "$T" 10.10.0.10',
    '-H "a: $T" 10.10.0.10'].map((sent) => `curl ${sent}`),
  ...COMMANDS.flatMap((name) => [`${name} "$T"`, `${name} $T`]),
];
/** Avec les seuls contenus qui y changent quelque chose. */
const OPTIONS = COMMANDS.flatMap((name) => [`${name} -"$T"`, `${name} x "$T"`]);
const OPTION_TEXTS = ["uns", "lettres", "é", "/", "ports", "bash: ", "mots"];
/** Lettres que ces commandes acceptent comme options, répétées. */
const LETTERS = { cat: "nAu", curl: "sL", echo: "en", id: "un", ps: "ewx", sudo: "kli", type: "atp", which: "as", nmap: "v", unset: "v", umask: "Sr", export: "p", set: "e",
  test: "f" };
/** Texte écrit dans le script lui-même. */
const WRITTEN = [": @", "X=@", "X=@ :", "export X=@", ": @*", ': "@"', "echo @ x", "for x in @; do :; done", ": > /tmp/@", "@", ": ${X:-@}", ": {a,b}@", ": ${T%@}"];
const letters = "abcdefghijklmnopqrstuvwxyz";
const NAMES = [...letters].flatMap((a) => [...letters].flatMap((b) => [...letters].map((c) => `x${a}${b}${c}`)));
const cmd = (line) => ({ type: "cmd", line });
const file = (path, content) => ({ type: "file-write", path, content });
const script = (body, times, turns) => file("f.sh", `for i in {1..${turns}}; do\n${`${body}\n`.repeat(times)}done\n`);
const files = (count, name) => [file("h.sh", `cd /tmp\nfor i in {1..${Math.ceil(count / 9)}}; do\n${[...Array(9)].map((_, k) => `> ${name}$i-${k}\n`).join("")}done\n`),
  cmd("bash scripts/h.sh")];
const variables = (count) => [...Array(Math.ceil(count / 1000))].map((_, k) => cmd(`export v${k}_{1..${Math.min(1000, count)}}=1`));
const many = (count, piece) => [...Array(count)].map((_, k) => piece(k)).join("");
/** Un nombre choisi par le joueur : préparation et commande pour `n`. Une ligne de script a 4 096 caractères au plus. */
const COUNTS = {
  mots: [2000, (n) => [[], `: ${"a ".repeat(n)}`]], "accolades {1..n}": [1000, (n) => [[], `: {1..${n}}`]],
  ...Object.fromEntries(COMMANDS.map((name) => [`${name} {1..n}`, [1000, (n) => [[], `${name} {1..${n}}`]]])),
  ...Object.fromEntries(["export a{1..n}=1", "unset a{1..n}", "printf %s {1..n}", "printf %f {1..n}", "test {1..n}", "curl -H{1..n}:1 10.10.0.10", "curl -d{1..n} 10.10.0.10",
    "ps -p{1..n}", "ps -C{1..n}", "nmap -p{1..n}", "for x in {1..n}; do :; done", "echo {1..n} | cat"].map((body) => [body, [1000, (n) => [[], body.replace("..n", `..${n}`)]]])),
  "affectations distinctes": [650, (n) => [[], many(n, (k) => `${NAMES[k]}= `)]], "affectations distinctes, commande": [650, (n) => [[], `${many(n, (k) => `${NAMES[k]}= `)}:`]],
  "affectations répétées, commande": [1000, (n) => [[], `${"x=1 ".repeat(n)}:`]], "ajouts, commande": [800, (n) => [[], `${"x+=1 ".repeat(n)}:`]],
  ...Object.fromEntries([': "$@"', ': "$*"', ": $*", "X=$*", 'X="$*"', "X=a$*", ": ${#@}", ": ${*#x}", ': "${*#x}"', ": ${*:+x}", ": ${@:-x}", "for x in $*; do :; done",
    'echo "$@"', "X=1$5", ': "$@" "$@"'].map((body) => [`${body}, n paramètres`,
    [4000, (n) => [[file("p.sh", `${body}\n`.repeat(100)), cmd(`L="${"a ".repeat(n / 2)}"; export L`)], "bash scripts/p.sh $L $L"]]])),
  ...Object.fromEntries(["ps -C", "ps -u", "ps -p", "kill -l",
    "nmap -p"].flatMap((name) => ["", "a".repeat(250)].map((start) => [`${name} liste de n éléments ${start.slice(0, 1)}`,
    [1000, (n) => [[cmd(`L=$(printf '${start}%s,' {1..${n}}); export L=\${L%,}`)], `${name} "$L"`]]]))),
  ...Object.fromEntries(["", "a".repeat(40),
    "a".repeat(250)].flatMap((start) => ["export @=1", "export @", "unset @",
    "curl -H@:1 10.10.0.10"].map((body) => [`${body}, n noms ${start.length}`, [1000, (n) => [[cmd(`P=x${start}; export P`)], body.replace("@", `$P{1001..${1000 + n}}`)]]]))),
  ...Object.fromEntries(['-d "$L" 10.10.0.10',
    '"10.10.0.10/?$L"'].flatMap((sent) => ["",
    "a".repeat(250)].map((start) => [`curl ${sent}, n champs ${start.length}`, [1000, (n) => [[cmd(`L=$(printf 'x${start}%s=1&' {1..${n}}); export L`)], `curl ${sent}`]]]))),
  "en-têtes de même nom": [1000, (n) => [[], `curl -HNom:{1..${n}} 10.10.0.10`]],
  redirections: [450, (n) => [[], `: ${"> /tmp/a ".repeat(n)}`]], "redirections distinctes": [330, (n) => [[], `: ${many(n, (k) => `> /tmp/${NAMES[k]} `)}`]],
  "redirections, /dev/null": [330, (n) => [[], `: ${"> /dev/null ".repeat(n)}`]], "redirections, 2>&1": [800, (n) => [[], `: ${"2>&1 ".repeat(n)}`]],
  "redirections <": [280, (n) => [[], `: ${"< /etc/passwd ".repeat(n)}`]],
  tubes: [500, (n) => [[], many(n, () => ": | ") + ":"]], "commandes ;": [500, (n) => [[], many(n, () => ":; ") + ":"]],
  ...Object.fromEntries(["env", "export", ": $(:)", ": $(X=1)", "X=$(:)", ": | :", "X=1 | X=1", "bash -c :", "bash -c X=1", "echo : | bash", "X=1 :", "X=1 bash -c :", "sudo -l",
    "set", "unset x", "bash v.sh"].map((body) => [`${body}, n variables`, [20000, (n) => [[...variables(n), file("v.sh", ":\n")], body.replace("v.sh", "scripts/v.sh")]]])),
  ...Object.fromEntries([": /tmp/*", ": /tmp/.*", ": /tmp/*z", ": /tmp/*/x", ": /*/*z", ": /tmp/*[!0-9]", "cat /tmp/zz",
    "> /tmp/zz"].flatMap((body) => ["f", "."].map((name) => [`${body}, n fichiers ${name}`, [8500, (n) => [files(n, name), body]]]))),
  "motifs répétés": [400, (n) => [files(900, "f"), `: ${"/tmp/*z ".repeat(n)}`]], "motifs répétés, cachés": [400, (n) => [files(900, "."), `: ${"/tmp/* ".repeat(n)}`]],
};

const quoted = (text) => `$'${text.replace(/[\\']/g, "\\$&").replaceAll("\n", "\\n")}'`;
/** `T` contient `piece` autant de fois que `size` octets le permettent, à une puissance de deux près. */
function variable([before, piece, after], size) {
  const doublings = Math.max(0, Math.floor(Math.log2(size / Buffer.byteLength(piece))));
  return cmd(`T=${quoted(piece)}; for i in {1..${Math.max(1, doublings)}}; do T=$T$T; done; T=${quoted(before)}$T${quoted(after)}; export T`);
}

function* cases() {
  for (const size of sizes.split(",").map(Number)) {
    for (const [title, text] of Object.entries(TEXTS)) {
      for (const place of [...PLACES, ...(OPTION_TEXTS.includes(title) ? OPTIONS : [])]) yield [`${place} | ${title} | ${size}`, [variable(text, size)], place];
      const written = text[0] + text[1].repeat(Math.max(1, Math.floor(Math.min(size, 4000) / text[1].length))) + text[2];
      if (!/['"\\$\n(]/.test(written)) for (const place of WRITTEN) yield [`${place} | ${title} écrits | ${Math.min(size, 4000)}`, [variable(["", "0", ""], 2048)], place.replace("@", () => written)];
    }
    for (const [name, letters] of Object.entries(LETTERS)) {
      for (const letter of letters) for (const dash of ["-", ""]) yield [`${name} ${dash}"$T" | ${letter} répété | ${size}`, [variable(["", letter, ""], size)],
        `${name} ${dash}"$T"`];
    }
    for (const [title, [most, build]] of Object.entries(COUNTS)) {
      const count = Math.max(1, Math.round((most * size) / 524_288));
      yield [`${title} | n = ${count}`, ...build(count)];
    }
  }
}
/** Où va ce qu'écrit le script. */
const OUTPUTS = { muet: "> /dev/null 2>&1", fichiers: "2> e > s", écran: "" };

async function main() {
  const wanted = new RegExp(filter, "u");
  const waiting = [];
  for (const [title, actions, body] of cases()) {
    for (const [output, target] of Object.entries(OUTPUTS)) {
      if (wanted.test(`${title} | ${output}`)) waiting.push({ name: `${title} | ${output}`, actions, body, target });
    }
  }
  const player = createPlayer();
  const whole = await player.play([], BURN);
  player.close();
  console.log(`${waiting.length} mesures ; tout le travail non compté : ${Math.round(whole.elapsed)} ms, ${whole.turn} tours`);
  await Promise.all([...Array(Number(workers))].map(async () => {
    const player = createPlayer();
    for (let next = waiting.shift(); next; next = waiting.shift()) console.log(`${await measure(player, next, whole.turn)} ${next.name}`);
    player.close();
  }));
}

/** Durée d'une ligne, et la part du travail non compté qu'elle dépense : ce qui en reste se mesure avec une commande au travail connu. */
async function measure(player, { actions, body, target }, wholeTurns) {
  const { elapsed, stop } = await player.play([...actions, script(body, 10, 1000)], `bash scripts/f.sh ${target}`);
  let share = stop === "travail" ? 1 : 0;
  if (!share && elapsed > 300 && elapsed < GIVEN_UP) {
    const rest = await player.play([...actions, script(body, 5, 300)], `bash scripts/f.sh ${target}; ${BURN}`);
    share = rest.stop === "travail" ? (1 - rest.turn / wholeTurns) * (10_000 / 1_500) : NaN;
  }
  // Une ligne qui finit de dépenser ce travail à une autre commande durerait ceci.
  const longest = elapsed + (1 - Math.min(1, share)) * 1_900;
  const isShort = share >= 1 && elapsed < 1_100;
  const flag = elapsed >= GIVEN_UP || longest > 2_600 ? "TROP LONG " : isShort ? "TROP COURT" : "          ";
  return `${flag} ${String(Math.round(elapsed)).padStart(5)} ms ${String(Math.round(share * 100)).padStart(4)} % ${stop.padEnd(20)}`;
}

/** Épuise à elle seule le travail d'une ligne. */
const BURN = `for i in {1..690}; do ${": {1..1000}; ".repeat(7)}done`;

/** Un moteur dans son propre processus léger : une ligne trop longue s'abandonne. */
function createPlayer() {
  let worker;
  const play = (actions, line) => new Promise((done) => {
    worker ??= new Worker(new URL(import.meta.url), { workerData: MODULE.href, argv: process.argv.slice(2) });
    let timer;
    const finish = (result, isLost) => {
      clearTimeout(timer);
      worker.off("error", failed).off("message", received);
      if (isLost) worker = void worker.terminate();
      done(result);
    };
    const failed = (error) => finish({ elapsed: NaN, turn: 0, stop: String(error).slice(0, 80) }, true);
    const received = (message) => {
      if (message !== "prêt") return finish(message, false);
      timer = setTimeout(() => finish({ elapsed: GIVEN_UP, turn: 0, stop: "abandon" }, true), GIVEN_UP);
    };
    worker.on("error", failed).on("message", received);
    worker.postMessage({ actions, line });
  });
  return { play, close: () => worker?.terminate() };
}

if (!isMainThread) {
  const engine = await import(new URL("engine.js", workerData));
  engine.initSync({ module: readFileSync(new URL("engine_bg.wasm", workerData)) });
  // L'horloge du module est arrêtée : une ligne n'est pas annulée au bout de 3 secondes, sa durée entière est mesurée.
  const now = performance.now.bind(performance);
  performance.now = () => 0;
  parentPort.on("message", ({ actions, line }) => {
    const session = engine.GameSession.restore("initiation", "2026-12-08T13:32:00.000Z", actions);
    parentPort.postMessage("prêt");
    const start = now();
    const { stderr } = session.execute(line);
    const elapsed = now() - start;
    const turn = Number(session.execute("echo $i").stdout);
    session.free();
    parentPort.postMessage({ elapsed, turn, stop: stderr.includes(WORK) ? "travail" : /\(CyberLab\)[^\n]*/.exec(stderr.slice(-300))?.[0].slice(11, 60) ?? "" });
  });
} else if (!existsSync(new URL("engine.js", MODULE))) {
  throw new Error("Module absent : lance backend/scripts/build-wasm.sh");
} else {
  await main();
}
