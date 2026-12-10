import { isName } from "../shell/ast";
import { decodeEscapes } from "../shell/escapes";
import { canExec, canRead, canWrite, S_ISGID, S_ISUID, S_ISVTX } from "../world/perm";
import { VfsError, vfsMessage, type NodeInfo } from "../world/vfs";
import { unsupportedOption } from "./fs";
import { MAX_OUTPUT } from "./limits";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * Commandes internes du shell : exécutées par la session elle-même (dossier courant, variables), pas par
 * un programme du système.
 */

const lines = (manual: string[]) => manual.join("\n");
const INT64_MAX = BigInt("9223372036854775807");
const INT64_MIN = -INT64_MAX - BigInt(1);
const UINT64_MAX = BigInt("18446744073709551615");

const ok = (stdout = ""): CommandResult => ({ stdout, exitCode: 0 });
const err = (stderr: string, exitCode = 1): CommandResult => ({ stdout: "", stderr, exitCode });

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
    let abs = host.vfs.resolve(session.cwd, target, session.home);
    const cred = session.cred;
    let ino: number;
    try {
      let info: NodeInfo;
      try {
        info = host.vfs.inspect(abs, { cred });
      } catch (e) {
        // `cd .` dans un dossier déplacé : bash refait chdir(".") sur le dossier lui-même, qui existe
        // toujours ; PWD devient son nouveau chemin.
        const moved = target === "." && e instanceof VfsError && e.code === "ENOENT" && session.cwdIno !== undefined ? host.vfs.pathOfIno(session.cwdIno) : null;
        if (moved === null) throw e;
        abs = moved;
        info = host.vfs.inspect(abs, { cred });
      }
      if (info.kind !== "dir") return err(`bash: cd: ${target}: Not a directory`);
      // Entrer dans un dossier demande le droit de le traverser (x).
      if (!canExec(info, cred)) return err(`bash: cd: ${target}: Permission denied`);
      ino = info.ino;
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      return err(`bash: cd: ${target}: ${vfsMessage(e.code)}`);
    }
    session.env.set("OLDPWD", session.cwd);
    session.cwd = abs;
    session.cwdIno = ino;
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
      if (!isName(m[1])) {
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
      if (!isName(a)) {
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

const UNARY_FILE = new Set(["-e", "-f", "-d", "-s", "-r", "-w", "-x", "-L", "-h", "-p", "-S", "-b", "-c", "-O", "-G", "-u", "-g", "-k"]);
const UNARY_UNSUPPORTED = new Set(["-t", "-N"]);
const BINARY = new Set(["=", "==", "!=", "<", ">", "-eq", "-ne", "-lt", "-le", "-gt", "-ge", "-nt", "-ot", "-ef"]);

/** Opérateur unaire ; `-a` l'est aussi en position d'opérande (`[ -a f ]` : comme `-e`). */
function isUnary(op: string): boolean {
  return UNARY_FILE.has(op) || UNARY_UNSUPPORTED.has(op) || op === "-z" || op === "-n" || op === "-a";
}

function makeTest(ctx: CommandContext, tool: string) {
  const { session, host } = ctx;
  const vfs = host.vfs;
  const fail = (message: string) => new TestError(`bash: ${tool}: ${message}`);

  const integer = (s: string): bigint => {
    const t = s.trim();
    // Comme bash : un entier hors de 64 bits n'est pas un entier valide.
    const v = /^[+-]?\d+$/.test(t) ? BigInt(t) : null;
    if (v === null || v > INT64_MAX || v < INT64_MIN) throw fail(`${s}: integer expression expected`);
    return v;
  };

  const unary = (op: string, arg: string): boolean => {
    if (op === "-z") return arg === "";
    if (op === "-n") return arg !== "";
    if (UNARY_UNSUPPORTED.has(op)) throw new TestError(`(CyberLab) l'opérateur « ${op} » de ${tool} n'est pas simulé.`);
    if (arg === "") return false;
    const abs = vfs.resolve(session.cwd, arg, session.home);
    // Droits réels de l'identité du shell (comme access(2)) ; liens suivis sauf pour -L/-h.
    const cred = session.cred;
    const info = vfs.stat(abs, cred);
    switch (op) {
      case "-e":
      case "-a":
        return info !== null;
      case "-f":
        return info?.kind === "file" && !info.device;
      case "-d":
        return info?.kind === "dir";
      case "-s":
        return info !== null && info.size > 0;
      case "-r":
        return info !== null && canRead(info, cred);
      case "-w":
        return info !== null && canWrite(info, cred);
      case "-x":
        return info !== null && canExec(info, cred);
      case "-c":
        return info?.device !== undefined;
      case "-L":
      case "-h":
        return vfs.lstat(abs, cred)?.kind === "symlink";
      case "-O":
        return info !== null && info.owner === cred.uid;
      case "-G":
        return info !== null && info.group === cred.gid;
      case "-u":
        return info !== null && (info.mode & S_ISUID) !== 0;
      case "-g":
        return info !== null && (info.mode & S_ISGID) !== 0;
      case "-k":
        return info !== null && (info.mode & S_ISVTX) !== 0;
      default:
        // Ni tubes nommés, ni sockets, ni périphériques blocs.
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

/**
 * Argument entier de printf, comme `strtoimax` de bash (`0x…` hexadécimal, `0…` octal, `'a` code du
 * caractère). Invalide : le début lisible (ou 0) et « invalid number » ; hors limites : la limite et un
 * avertissement. Les conversions non signées (`%u %o %x`) acceptent jusqu'à 2^64-1.
 */
function printfInteger(arg: string, unsigned: boolean, errors: string[]): bigint {
  if (arg === "") return BigInt(0);
  if (/^['"]/.test(arg)) return BigInt(arg.length > 1 ? arg.codePointAt(1)! : 0);
  const t = arg.trim();
  let v: bigint;
  if (/^[+-]?0[xX][0-9A-Fa-f]+$/.test(t)) v = t.startsWith("-") ? -BigInt(t.slice(1)) : BigInt(t.replace(/^\+/, ""));
  else if (/^[+-]?0[0-7]+$/.test(t)) v = (t.startsWith("-") ? -BigInt(1) : BigInt(1)) * BigInt(`0o${t.replace(/^[+-]?0/, "")}`);
  else if (/^[+-]?\d+$/.test(t)) v = BigInt(t);
  else {
    errors.push(`bash: printf: ${arg}: invalid number`);
    const prefix = /^[+-]?\d+/.exec(t);
    return prefix ? BigInt(prefix[0]) : BigInt(0);
  }
  const max = unsigned ? UINT64_MAX : INT64_MAX;
  if (v > max || v < INT64_MIN) {
    errors.push(`bash: printf: warning: ${arg}: Numerical result out of range`);
    return v > max ? max : INT64_MIN;
  }
  return v;
}

/** Argument à virgule de printf (`%f %e %g`) ; invalide : 0 et « invalid number ». */
function printfFloat(arg: string, errors: string[]): number {
  if (arg === "") return 0;
  if (/^['"]/.test(arg)) return arg.length > 1 ? arg.codePointAt(1)! : 0;
  const t = arg.trim();
  if (/^[+-]?0[xX][0-9A-Fa-f]+$/.test(t)) return Number(printfInteger(t, false, errors));
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) || /^[+-]?(inf|infinity|nan)$/i.test(t)) return Number(t.replace(/^([+-]?)inf(inity)?$/i, "$1Infinity"));
  errors.push(`bash: printf: ${arg}: invalid number`);
  return 0;
}

/** `%d %i %u %o %x %X` : chiffres, précision (zéros minimum), `#`, signe, zéros de remplissage. */
export function formatInteger(conv: string, v: bigint, flags: string, width: number, precision: number | undefined): string {
  const signed = conv === "d" || conv === "i";
  const value = signed ? v : BigInt.asUintN(64, v);
  const magnitude = value < BigInt(0) ? -value : value;
  const radix = conv === "o" ? 8 : conv === "x" || conv === "X" ? 16 : 10;
  let digits = magnitude.toString(radix);
  if (conv === "X") digits = digits.toUpperCase();
  if (precision !== undefined) digits = digits.padStart(precision, "0");
  if (flags.includes("#") && conv === "o" && !digits.startsWith("0")) digits = `0${digits}`;
  if (flags.includes("#") && radix === 16 && magnitude !== BigInt(0)) digits = (conv === "x" ? "0x" : "0X") + digits;
  let sign = "";
  if (value < BigInt(0)) sign = "-";
  else if (signed && flags.includes("+")) sign = "+";
  else if (signed && flags.includes(" ")) sign = " ";
  if (flags.includes("0") && !flags.includes("-") && precision === undefined) digits = digits.padStart(width - sign.length, "0");
  return sign + digits;
}

/** `%f %e %g` (précision 6 par défaut ; au-delà de 100 chiffres, des zéros). */
function formatFloat(conv: string, n: number, flags: string, width: number, precision: number | undefined): string {
  const p = precision ?? 6;
  const abs = Math.abs(n);
  const zeros = (k: number) => "0".repeat(Math.max(0, k - 100));
  let body: string;
  if (!Number.isFinite(abs)) body = Number.isNaN(abs) ? "nan" : "inf";
  else if (conv === "f" || conv === "F") body = abs.toFixed(Math.min(p, 100)) + zeros(p);
  else if (conv === "e" || conv === "E") {
    body = abs.toExponential(Math.min(p, 100)).replace(/e([+-])(\d)$/, "e$10$2");
    if (p > 100) body = body.replace("e", `${zeros(p)}e`);
  } else body = String(Number(abs.toPrecision(Math.min(Math.max(p, 1), 100))));
  if (conv === "E" || conv === "G" || conv === "F") body = body.toUpperCase();
  let sign = "";
  if (n < 0 || Object.is(n, -0)) sign = "-";
  else if (flags.includes("+")) sign = "+";
  else if (flags.includes(" ")) sign = " ";
  if (flags.includes("0") && !flags.includes("-") && Number.isFinite(abs)) body = body.padStart(width - sign.length, "0");
  return sign + body;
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
        // Largeur et précision bornées à la sortie maximale (la sortie est tronquée de toute façon).
        let flagSet = flags;
        let width = widthSpec === "*" ? Number(printfInteger(next() ?? "", false, errors)) : Number(widthSpec ?? 0);
        if (width < 0) {
          flagSet += "-";
          width = -width;
        }
        width = Math.min(width, MAX_OUTPUT);
        let precision: number | undefined;
        if (precSpec !== undefined) {
          precision = precSpec === "*" ? Number(printfInteger(next() ?? "", false, errors)) : Number(precSpec || "0");
          precision = precision < 0 ? undefined : Math.min(precision, MAX_OUTPUT);
        }
        const arg = next() ?? "";
        let text: string;
        if (conv === "s" || conv === "b" || conv === "c") {
          let str = arg;
          if (conv === "b") {
            const d = decodeEscapes(str, "echo");
            str = d.text;
            if (d.stop) stop = true;
          }
          if (conv === "c") str = [...str][0] ?? "";
          text = precision !== undefined ? [...str].slice(0, precision).join("") : str;
        } else if ("diouxX".includes(conv)) {
          text = formatInteger(conv, printfInteger(arg, !"di".includes(conv), errors), flagSet, width, precision);
        } else {
          text = formatFloat(conv, printfFloat(arg, errors), flagSet, width, precision);
        }
        out += flagSet.includes("-") ? text.padEnd(width, " ") : text.padStart(width, " ");
        if (out.length > MAX_OUTPUT) stop = true;
      }
      // Format réutilisé tant qu'il reste des arguments (et qu'il en consomme).
      if (used === before) break;
    } while (used < values.length && !stop);
    return { stdout: out, ...(errors.length > 0 ? { stderr: errors.join("\n") } : {}), exitCode: errors.length > 0 ? 1 : 0 };
  },
};

export const builtinCommands: Command[] = [trueCommand, falseCommand, colon, cd, exportCommand, unset, env, set, testCommand, bracket, echo, printf];
