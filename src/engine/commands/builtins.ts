import { decodeEscapes } from "../shell/escapes";
import { unsupportedOption } from "./fs";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * Commandes internes du shell : exécutées par la session elle-même (dossier courant, variables), pas par
 * un programme du système.
 */

const lines = (manual: string[]) => manual.join("\n");
const ok = (stdout = ""): CommandResult => ({ stdout, exitCode: 0 });
const err = (stderr: string, exitCode = 1): CommandResult => ({ stdout: "", stderr, exitCode });
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const trueCommand: Command = {
  name: "true",
  summary: "Ne fait rien et réussit (code de sortie 0).",
  manual: lines([
    "true",
    "",
    "À quoi ça sert : ne rien faire, avec succès (code de sortie 0). Utile pour tester && et || :",
    "  true && echo oui     affiche oui",
    "  true || echo non     n'affiche rien",
  ]),
  run: () => ok(),
};

const falseCommand: Command = {
  name: "false",
  summary: "Ne fait rien et échoue (code de sortie 1).",
  manual: lines([
    "false",
    "",
    "À quoi ça sert : ne rien faire, en échouant (code de sortie 1). Utile pour tester && et || :",
    "  false && echo oui    n'affiche rien",
    "  false || echo non    affiche non",
  ]),
  run: () => ({ stdout: "", exitCode: 1 }),
};

const colon: Command = {
  name: ":",
  summary: "Ne fait rien et réussit (comme true).",
  manual: lines([
    ": [arguments]",
    "",
    "À quoi ça sert : une commande qui ne fait rien (ses arguments sont développés puis ignorés).",
    "Exemple : for i in 1 2 3; do :; done   une boucle qui ne fait rien.",
  ]),
  run: () => ok(),
};

// ———————————————————————————————————————— cd

const cd: Command = {
  name: "cd",
  summary: "Change de répertoire courant.",
  manual: lines([
    "cd [chemin]",
    "",
    "À quoi ça sert : se déplacer dans l'arborescence de fichiers.",
    "",
    "Exemples :",
    "  cd notes   entre dans le dossier « notes »",
    "  cd ..      remonte d'un dossier",
    "  cd /etc    va à un chemin absolu",
    "  cd         sans argument, retourne dans ton dossier personnel (~, la variable $HOME)",
    "  cd -       revient au dossier précédent (la variable $OLDPWD) et l'affiche",
    "",
    "Tape « pwd » pour savoir où tu es.",
  ]),
  run({ argv, session, host }) {
    let args = argv.slice(1);
    if (args[0] === "--") args = args.slice(1);
    else if (args[0] !== undefined && args[0].startsWith("-") && args[0] !== "-") return unsupportedOption("cd", args[0]);
    if (args.length > 1) return err("bash: cd: too many arguments");
    let target: string | undefined = args[0];
    let show = false;
    if (target === undefined) {
      target = session.env.get("HOME");
      if (target === undefined) return err("bash: cd: HOME not set");
    } else if (target === "-") {
      target = session.env.get("OLDPWD");
      if (target === undefined) return err("bash: cd: OLDPWD not set");
      show = true;
    }
    if (target === "") return ok();
    const abs = host.vfs.resolve(session.cwd, target, session.home);
    const kind = host.vfs.stat(abs);
    if (kind === null) return err(`bash: cd: ${target}: No such file or directory`);
    if (kind === "file") return err(`bash: cd: ${target}: Not a directory`);
    session.env.set("OLDPWD", session.cwd);
    session.cwd = abs;
    session.env.set("PWD", abs);
    return ok(show ? `${abs}\n` : "");
  },
};

// ———————————————————————————————————————— variables

/** `"valeur"` comme l'affiche `declare -p` (`"`, `\`, `$`, `` ` `` protégés). */
const declareQuote = (v: string) => `"${v.replace(/[\\"$`]/g, (c) => `\\${c}`)}"`;

const exportCommand: Command = {
  name: "export",
  summary: "Exporte des variables (visibles par env et les programmes lancés).",
  manual: lines([
    "export NOM[=valeur]...",
    "",
    "À quoi ça sert : rendre une variable visible par les programmes lancés depuis le shell (env la montre).",
    "Une variable créée par NOM=valeur reste propre au shell tant qu'elle n'est pas exportée.",
    "",
    "Exemples :",
    "  export CIBLE=10.10.0.10   crée et exporte la variable",
    "  export CIBLE              exporte une variable existante",
    "  export                    liste les variables exportées (format declare -x)",
  ]),
  run({ argv, session }) {
    let args = argv.slice(1);
    if (args[0] === "-p") args = args.slice(1);
    else if (args[0] === "--") args = args.slice(1);
    else if (args[0] !== undefined && args[0].startsWith("-") && args[0] !== "-") return unsupportedOption("export", args[0]);
    if (args.length === 0) {
      const names = [...session.exported].sort();
      const stdout = names
        .map((n) => {
          const v = session.env.get(n);
          return v === undefined ? `declare -x ${n}\n` : `declare -x ${n}=${declareQuote(v)}\n`;
        })
        .join("");
      return ok(stdout);
    }
    const errors: string[] = [];
    for (const a of args) {
      const m = /^([^=+]*)(\+?=)?([\s\S]*)$/.exec(a)!;
      if (!NAME.test(m[1])) {
        errors.push(`bash: export: \`${a}': not a valid identifier`);
        continue;
      }
      if (m[2] === "=") session.env.set(m[1], m[3]);
      else if (m[2] === "+=") session.env.set(m[1], (session.env.get(m[1]) ?? "") + m[3]);
      session.exported.add(m[1]);
    }
    return errors.length > 0 ? err(errors.join("\n")) : ok();
  },
};

const unset: Command = {
  name: "unset",
  summary: "Supprime des variables.",
  manual: lines([
    "unset NOM...",
    "",
    "À quoi ça sert : supprimer une variable du shell (et de l'environnement si elle était exportée).",
    "Exemple : unset CIBLE",
  ]),
  run({ argv, session }) {
    let args = argv.slice(1);
    if (args[0] === "-v" || args[0] === "--") args = args.slice(1);
    else if (args[0] !== undefined && args[0].startsWith("-") && args[0] !== "-") return unsupportedOption("unset", args[0]);
    const errors: string[] = [];
    for (const a of args) {
      if (!NAME.test(a)) {
        errors.push(`bash: unset: \`${a}': not a valid identifier`);
        continue;
      }
      session.env.delete(a);
      session.exported.delete(a);
    }
    return errors.length > 0 ? err(errors.join("\n")) : ok();
  },
};

const env: Command = {
  name: "env",
  summary: "Affiche les variables d'environnement (exportées).",
  manual: lines([
    "env",
    "",
    "À quoi ça sert : lister les variables d'environnement, une par ligne (NOM=valeur) : celles que",
    "les programmes lancés depuis le shell reçoivent (créées avec export, ou présentes dès la connexion).",
    "",
    "Exemples :",
    "  env | grep PATH   retrouve une variable",
    "  A=1 env           env voit A seulement pendant cette commande",
    "",
    "Les options et « env NOM=valeur commande » ne sont pas simulés : écris « NOM=valeur commande ».",
  ]),
  run({ argv, session }) {
    const args = argv.slice(1);
    if (args.length > 0) {
      if (args[0].startsWith("-")) return unsupportedOption("env", args[0]);
      return err(`(CyberLab) « env ${args.join(" ")} » n'est pas simulé : tape plutôt « ${args.join(" ")} » (avec NOM=valeur devant si besoin).`, 2);
    }
    let stdout = "";
    for (const [k, v] of session.env) if (session.exported.has(k)) stdout += `${k}=${v}\n`;
    return ok(stdout);
  },
};

const set: Command = {
  name: "set",
  summary: "Options du shell (non simulé).",
  manual: lines([
    "set",
    "",
    "Dans bash, set liste toutes les variables ou change les options du shell (set -e, set -x…).",
    "Ce n'est pas simulé dans CyberLab : tape « env » pour voir les variables exportées,",
    "ou « echo $NOM » pour une variable.",
  ]),
  run: () => err("(CyberLab) la commande « set » n'est pas simulée : tape « env » pour voir les variables exportées, ou « echo $NOM ».", 2),
};

// ———————————————————————————————————————— test / [

class TestError extends Error {}

const UNARY_FILE = new Set(["-e", "-f", "-d", "-s", "-r", "-w", "-x", "-L", "-h", "-p", "-S", "-b", "-c"]);
const UNARY_UNSUPPORTED = new Set(["-t", "-O", "-G", "-u", "-g", "-k", "-N"]);
const BINARY = new Set(["=", "==", "!=", "<", ">", "-eq", "-ne", "-lt", "-le", "-gt", "-ge", "-nt", "-ot", "-ef"]);

function isUnary(op: string): boolean {
  return UNARY_FILE.has(op) || UNARY_UNSUPPORTED.has(op) || op === "-z" || op === "-n";
}

function makeTest(ctx: CommandContext, tool: string) {
  const { session, host } = ctx;
  const vfs = host.vfs;
  const fail = (message: string) => new TestError(`bash: ${tool}: ${message}`);

  const integer = (s: string): bigint => {
    const t = s.trim();
    if (!/^[+-]?\d+$/.test(t)) throw fail(`${s}: integer expression expected`);
    return BigInt(t);
  };

  const unary = (op: string, arg: string): boolean => {
    if (op === "-z") return arg === "";
    if (op === "-n") return arg !== "";
    if (UNARY_UNSUPPORTED.has(op)) throw new TestError(`(CyberLab) l'opérateur « ${op} » de ${tool} n'est pas simulé.`);
    if (arg === "") return false;
    const abs = vfs.resolve(session.cwd, arg, session.home);
    const kind = vfs.stat(abs);
    switch (op) {
      case "-e":
        return kind !== null;
      case "-f":
        return kind === "file" && abs !== "/dev/null";
      case "-d":
        return kind === "dir";
      case "-s":
        return kind === "dir" || (kind === "file" && vfs.read(abs).length > 0);
      // Droits de ls -l : fichiers -rw-r--r-- et dossiers drwxr-xr-x de l'utilisateur.
      case "-r":
      case "-w":
        return kind !== null;
      case "-x":
        return kind === "dir";
      case "-c":
        return abs === "/dev/null";
      default:
        // Ni liens, ni tubes nommés, ni sockets, ni périphériques blocs.
        return false;
    }
  };

  const binary = (a: string, op: string, b: string): boolean => {
    switch (op) {
      case "=":
      case "==":
        return a === b;
      case "!=":
        return a !== b;
      case "<":
        return a < b;
      case ">":
        return a > b;
      case "-eq":
        return integer(a) === integer(b);
      case "-ne":
        return integer(a) !== integer(b);
      case "-lt":
        return integer(a) < integer(b);
      case "-le":
        return integer(a) <= integer(b);
      case "-gt":
        return integer(a) > integer(b);
      case "-ge":
        return integer(a) >= integer(b);
      default:
        throw new TestError(`(CyberLab) l'opérateur « ${op} » de ${tool} n'est pas simulé.`);
    }
  };

  /** Analyse générale (plus de 4 arguments) : `-o` < `-a` < `!` < primaire, parenthèses. */
  const general = (args: string[]): boolean => {
    let i = 0;
    const or = (): boolean => {
      let v = and();
      while (args[i] === "-o") {
        i++;
        const r = and();
        v = v || r;
      }
      return v;
    };
    const and = (): boolean => {
      let v = not();
      while (args[i] === "-a") {
        i++;
        const r = not();
        v = v && r;
      }
      return v;
    };
    const not = (): boolean => {
      if (args[i] === "!") {
        i++;
        return !not();
      }
      return primary();
    };
    const primary = (): boolean => {
      const a = args[i];
      if (a === undefined) throw fail("argument expected");
      if (a === "(") {
        i++;
        const v = or();
        if (args[i] !== ")") throw fail("`)' expected");
        i++;
        return v;
      }
      if (args[i + 1] !== undefined && BINARY.has(args[i + 1])) {
        if (args[i + 2] === undefined) throw fail(`${args[i + 1]}: argument expected`);
        const v = binary(a, args[i + 1], args[i + 2]);
        i += 3;
        return v;
      }
      if (isUnary(a)) {
        if (args[i + 1] === undefined) throw fail(`${a}: unary operator expected`);
        const v = unary(a, args[i + 1]);
        i += 2;
        return v;
      }
      i++;
      return a !== "";
    };
    const v = or();
    if (i < args.length) throw fail(`${args[i]}: binary operator expected`);
    return v;
  };

  /** Règles de POSIX selon le nombre d'arguments (0 à 4), puis analyse générale. */
  const evaluate = (args: string[]): boolean => {
    switch (args.length) {
      case 0:
        return false;
      case 1:
        return args[0] !== "";
      case 2:
        if (args[0] === "!") return args[1] === "";
        if (isUnary(args[0])) return unary(args[0], args[1]);
        throw fail(`${args[0]}: unary operator expected`);
      case 3:
        if (BINARY.has(args[1])) return binary(args[0], args[1], args[2]);
        if (args[1] === "-a" || args[1] === "-o") return general(args);
        if (args[0] === "!") return !evaluate(args.slice(1));
        if (args[0] === "(" && args[2] === ")") return args[1] !== "";
        throw fail(`${args[1]}: binary operator expected`);
      case 4:
        if (args[0] === "!") return !evaluate(args.slice(1));
        if (args[0] === "(" && args[3] === ")") return evaluate(args.slice(1, 3));
        return general(args);
      default:
        return general(args);
    }
  };
  return evaluate;
}

function runTest(ctx: CommandContext, tool: "test" | "["): CommandResult {
  let args = ctx.argv.slice(1);
  if (tool === "[") {
    if (args[args.length - 1] !== "]") return err("bash: [: missing `]'", 2);
    args = args.slice(0, -1);
  }
  try {
    return { stdout: "", exitCode: makeTest(ctx, tool)(args) ? 0 : 1 };
  } catch (e) {
    if (e instanceof TestError) return err(e.message, 2);
    throw e;
  }
}

const TEST_MANUAL = (name: string) =>
  lines([
    name === "[" ? "[ expression ]" : "test expression",
    "",
    "À quoi ça sert : vérifier une condition ; le code de sortie vaut 0 si elle est vraie, 1 sinon.",
    "On l'utilise avec && et || (et plus tard dans des scripts).",
    "",
    "Fichiers :  -e existe   -f fichier ordinaire   -d dossier   -s non vide",
    "            -r lisible  -w modifiable          -x exécutable (ou dossier traversable)",
    "Chaînes :   -z vide     -n non vide            a = b   a != b",
    "Entiers :   -eq  -ne  -lt  -le  -gt  -ge       (égal, différent, <, ≤, >, ≥)",
    "Logique :   ! négation   -a et   -o ou   \\( … \\) parenthèses",
    "",
    "Exemples :",
    "  [ -f /etc/passwd ] && echo oui",
    "  test 3 -gt 2 && echo plus grand",
    "  [ \"$USER\" = root ] || echo pas root",
    "",
    "Avec [, le dernier argument doit être ] (entouré d'espaces).",
  ]);

const testCommand: Command = {
  name: "test",
  summary: "Vérifie une condition (fichier, chaîne, entier).",
  manual: TEST_MANUAL("test"),
  run: (ctx) => runTest(ctx, "test"),
};

const bracket: Command = {
  name: "[",
  summary: "Vérifie une condition : [ expression ] (comme test).",
  manual: TEST_MANUAL("["),
  run: (ctx) => runTest(ctx, "["),
};

// ———————————————————————————————————————— echo / printf

const echo: Command = {
  name: "echo",
  summary: "Affiche du texte.",
  manual: lines([
    "echo [-n] [-e] [texte...]",
    "",
    "À quoi ça sert : afficher du texte, ou en envoyer à une autre commande avec un pipe (|).",
    "",
    "Options courantes :",
    "  -n  n'ajoute pas de retour à la ligne final",
    "      Exemple : echo -n bonjour | base64",
    "  -e  interprète les séquences \\n (retour à la ligne), \\t (tabulation), \\\\ …",
    "      Exemple : echo -e 'nom\\tvaleur'",
    "",
    "Exemple : echo Salut le monde",
  ]),
  run({ argv }) {
    let args = argv.slice(1);
    let newline = true;
    let escapes = false;
    while (args.length > 0 && /^-[neE]+$/.test(args[0])) {
      for (const c of args[0].slice(1)) {
        if (c === "n") newline = false;
        else escapes = c === "e";
      }
      args = args.slice(1);
    }
    const text = args.join(" ");
    if (!escapes) return ok(text + (newline ? "\n" : ""));
    const decoded = decodeEscapes(text, "echo");
    return ok(decoded.text + (newline && !decoded.stop ? "\n" : ""));
  },
};

/** Valeur numérique d'un argument de printf (`'a` : code du caractère) ; `null` si invalide. */
function printfNumber(arg: string): number | null {
  if (arg === "") return 0;
  if (/^['"]/.test(arg)) return arg.length > 1 ? arg.codePointAt(1)! : 0;
  const t = arg.trim();
  if (/^[+-]?\d+$/.test(t)) return Number(t);
  if (/^[+-]?0[xX][0-9A-Fa-f]+$/.test(t)) return (t.startsWith("-") ? -1 : 1) * parseInt(t.replace(/^[+-]/, ""), 16);
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return Number(t);
  return null;
}

const printf: Command = {
  name: "printf",
  summary: "Affiche du texte mis en forme (%s, %d, %x…).",
  manual: lines([
    "printf FORMAT [arguments...]",
    "",
    "À quoi ça sert : afficher du texte selon un modèle. Chaque % du FORMAT est remplacé par un argument ;",
    "le format est réutilisé tant qu'il reste des arguments. Pas de retour à la ligne automatique : ajoute \\n.",
    "",
    "Conversions : %s texte, %d entier, %x / %X hexadécimal, %o octal, %c caractère,",
    "              %f nombre à virgule, %b texte avec séquences \\n, %% un signe %.",
    "Largeur et précision : %5s (aligné à droite), %-5s (à gauche), %03d (zéros), %.2f (2 décimales).",
    "",
    "Exemples :",
    "  printf '%s-%d\\n' port 80         affiche port-80",
    "  printf '%s\\n' a b c              une ligne par argument",
    "  printf '%x\\n' 255                affiche ff",
  ]),
  run({ argv }) {
    const args = argv.slice(1);
    if (args[0] === "--") args.shift();
    if (args.length === 0) return err("printf: usage: printf [-v var] format [arguments]", 2);
    if (args[0].startsWith("-") && args[0].length > 1) return unsupportedOption("printf", args[0]);
    const format = args[0];
    const values = args.slice(1);
    let out = "";
    const errors: string[] = [];
    let used = 0;
    let stop = false;
    const next = () => (used < values.length ? values[used++] : undefined);
    const spec = /%([-+ #0]*)(\*|\d+)?(?:\.(\*|\d*))?([diouxXcsbfFeEgG%])/y;
    do {
      const before = used;
      let i = 0;
      while (i < format.length && !stop) {
        const c = format[i];
        if (c === "\\") {
          let j = i + 1;
          if (/[0-7]/.test(format[j] ?? "")) while (j < format.length && j < i + 4 && /[0-7]/.test(format[j])) j++;
          else if (format[j] === "x") {
            j++;
            while (j < format.length && j < i + 4 && /[0-9A-Fa-f]/.test(format[j])) j++;
          } else j++;
          if (format[i + 1] === "c") {
            stop = true;
            break;
          }
          out += decodeEscapes(format.slice(i, j), "printf").text;
          i = j;
          continue;
        }
        if (c !== "%") {
          out += c;
          i++;
          continue;
        }
        spec.lastIndex = i;
        const m = spec.exec(format);
        if (!m) {
          const bad = format[i + 1] ?? "";
          return { stdout: out, stderr: [...errors, `bash: printf: \`${bad}': invalid format character`].join("\n"), exitCode: 1 };
        }
        i = spec.lastIndex;
        const [, flags, widthSpec, precSpec, conv] = m;
        if (conv === "%") {
          out += "%";
          continue;
        }
        const width = widthSpec === "*" ? Number(printfNumber(next() ?? "") ?? 0) : widthSpec ? Number(widthSpec) : 0;
        const precision = precSpec === undefined ? undefined : precSpec === "*" ? Number(printfNumber(next() ?? "") ?? 0) : Number(precSpec || "0");
        const arg = next();
        let text: string;
        if (conv === "s" || conv === "b" || conv === "c") {
          let s = arg ?? "";
          if (conv === "b") {
            const d = decodeEscapes(s, "echo");
            s = d.text;
            if (d.stop) stop = true;
          }
          if (conv === "c") s = [...s][0] ?? "";
          text = precision !== undefined ? [...s].slice(0, precision).join("") : s;
        } else {
          let n = printfNumber(arg ?? "");
          if (n === null) {
            errors.push(`bash: printf: ${arg}: invalid number`);
            n = 0;
          }
          if ("diouxX".includes(conv)) {
            const v = Math.trunc(n);
            const neg = v < 0 && (conv === "d" || conv === "i");
            const magnitude = conv === "d" || conv === "i" ? Math.abs(v) : v < 0 ? Number(BigInt.asUintN(64, BigInt(v))) : v;
            let digits = conv === "x" ? magnitude.toString(16) : conv === "X" ? magnitude.toString(16).toUpperCase() : conv === "o" ? magnitude.toString(8) : String(magnitude);
            if (precision !== undefined) digits = digits.padStart(precision, "0");
            if (flags.includes("#") && conv === "o" && !digits.startsWith("0")) digits = `0${digits}`;
            if (flags.includes("#") && (conv === "x" || conv === "X") && magnitude !== 0) digits = (conv === "x" ? "0x" : "0X") + digits;
            const sign = neg ? "-" : (conv === "d" || conv === "i") && flags.includes("+") ? "+" : (conv === "d" || conv === "i") && flags.includes(" ") ? " " : "";
            if (flags.includes("0") && !flags.includes("-") && precision === undefined) digits = digits.padStart(width - sign.length, "0");
            text = sign + digits;
          } else {
            const p = precision ?? 6;
            let body = conv === "f" || conv === "F" ? Math.abs(n).toFixed(p) : conv === "e" || conv === "E" ? Math.abs(n).toExponential(p).replace(/e([+-])(\d)$/, "e$10$2") : String(Number(Math.abs(n).toPrecision(p || 1)));
            if (conv === "E" || conv === "G") body = body.toUpperCase();
            const sign = n < 0 ? "-" : flags.includes("+") ? "+" : flags.includes(" ") ? " " : "";
            if (flags.includes("0") && !flags.includes("-")) body = body.padStart(width - sign.length, "0");
            text = sign + body;
          }
        }
        out += flags.includes("-") ? text.padEnd(width, " ") : text.padStart(width, " ");
      }
      // Format réutilisé tant qu'il reste des arguments (et qu'il en consomme).
      if (used === before) break;
    } while (used < values.length && !stop);
    return { stdout: out, ...(errors.length > 0 ? { stderr: errors.join("\n") } : {}), exitCode: errors.length > 0 ? 1 : 0 };
  },
};

export const builtinCommands: Command[] = [trueCommand, falseCommand, colon, cd, exportCommand, unset, env, set, testCommand, bracket, echo, printf];
