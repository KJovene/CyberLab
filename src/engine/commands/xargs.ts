import { deepNotice, runChild } from "./exec";
import { unsupportedOption } from "./fs";
import { MAX_FILE_ARGS, MAX_OUTPUT, workNotice } from "./limits";
import { chargeText, TextOutput, textWorkNotice } from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * `xargs` de GNU findutils : lit des éléments sur l'entrée standard (séparés par des blancs, avec les
 * guillemets et `\` de xargs ; une ligne par élément avec `-I` ; un délimiteur exact avec `-d`) et lance
 * la commande (défaut : `echo`) avec ces éléments : `-n` par lot, `-I {}` une fois par ligne en
 * remplaçant `{}`, `-r` rien si l'entrée est vide. Les commandes passent par la session comme pour
 * `find -exec` (`runChild` : identité du shell, travail de la ligne, jamais interactives).
 *
 * Différence assumée avec GNU : sans `-n`, un lot compte au plus `MAX_FILE_ARGS` arguments (les
 * commandes simulées refusent davantage de fichiers, comme si la ligne dépassait ARG_MAX) ; la sortie
 * est la même. Chaque commande lancée dépense le travail de la ligne, plus la taille de ses arguments
 * (comme un texte lu) : `-n1` sur une énorme entrée ou `-I` avec beaucoup de remplacements s'arrêtent
 * avec le message de travail épuisé.
 */

/** Taille maximale d'une ligne de commande construite (`-s` par défaut de GNU : 128 Kio). */
export const MAX_XARGS_LINE = 128 * 1024;

const fail = (stderr: string, exitCode = 1): CommandResult => ({ stdout: "", stderr, exitCode });

interface Options {
  maxArgs: number | null;
  replace: string | null;
  delim: string | null;
  noRunIfEmpty: boolean;
  command: string[];
  warnings: string[];
}

/** Délimiteur de `-d` : un caractère ou une séquence `\n`, `\t`, `\\`, `\xHH`, `\ooo`. */
function parseDelim(spec: string): string | null {
  if (spec.length === 1) return spec;
  if (spec[0] !== "\\") return null;
  const simple: Record<string, string> = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\" };
  const rest = spec.slice(1);
  if (rest.length === 1 && simple[rest] !== undefined) return simple[rest];
  if (/^x[0-9A-Fa-f]{1,2}$/.test(rest)) return String.fromCharCode(parseInt(rest.slice(1), 16));
  if (/^[0-7]{1,3}$/.test(rest)) return String.fromCharCode(parseInt(rest, 8) & 0xff);
  return null;
}

function parseOptions(args: string[]): Options | CommandResult {
  const o: Options = { maxArgs: null, replace: null, delim: null, noRunIfEmpty: false, command: [], warnings: [] };
  const warnings = o.warnings;
  let i = 0;
  const setMax = (v: string): CommandResult | null => {
    if (!/^\d+$/.test(v)) return fail(`xargs: invalid number "${v}" for -n option\nTry 'xargs --help' for more information.`);
    const n = Number(v);
    if (n < 1) return fail(`xargs: value ${v} for -n option should be >= 1\nTry 'xargs --help' for more information.`);
    if (o.replace !== null) {
      warnings.push("xargs: warning: options --max-args and --replace/-I/-i are mutually exclusive, ignoring previous --replace value");
      o.replace = null;
    }
    o.maxArgs = n;
    return null;
  };
  const setReplace = (v: string) => {
    if (o.maxArgs !== null) {
      warnings.push("xargs: warning: options --replace/-I/-i and --max-args are mutually exclusive, ignoring previous --max-args value");
      o.maxArgs = null;
    }
    o.replace = v;
  };
  const setDelim = (v: string): CommandResult | null => {
    const d = parseDelim(v);
    if (d === null) return fail(`xargs: Invalid input delimiter specification ${v}: the delimiter must be either a single character or an escape sequence starting with \\.`);
    o.delim = d;
    return null;
  };
  const nul = () => fail("xargs: (CyberLab) l'option -0 n'est pas simulée (ni find -print0) : pour des noms avec espaces, utilise xargs -d '\\n'.");
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      i++;
      break;
    }
    if (!a.startsWith("-") || a === "-") break;
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq === -1 ? a : a.slice(0, eq);
      const value = eq === -1 ? undefined : a.slice(eq + 1);
      let err: CommandResult | null = null;
      if (name === "--no-run-if-empty") o.noRunIfEmpty = true;
      else if (name === "--null") return nul();
      else if (name === "--replace") setReplace(value ?? "{}");
      else if (name === "--max-args" || name === "--delimiter") {
        const v = value ?? args[++i];
        if (v === undefined) return fail(`xargs: option '${name}' requires an argument\nTry 'xargs --help' for more information.`);
        err = name === "--max-args" ? setMax(v) : setDelim(v);
      } else return unsupportedOption("xargs", name);
      if (err) return err;
      continue;
    }
    let consumed = false;
    for (let j = 1; j < a.length && !consumed; j++) {
      const c = a[j];
      if (c === "r") o.noRunIfEmpty = true;
      else if (c === "0") return nul();
      else if (c === "n" || c === "I" || c === "d") {
        const v = j + 1 < a.length ? a.slice(j + 1) : args[++i];
        if (v === undefined) return fail(`xargs: option requires an argument -- '${c}'\nTry 'xargs --help' for more information.`);
        const err = c === "n" ? setMax(v) : c === "d" ? setDelim(v) : (setReplace(v), null);
        if (err) return err;
        consumed = true;
      } else return unsupportedOption("xargs", `-${c}`);
    }
  }
  o.command = args.slice(i);
  if (o.command.length === 0) o.command = ["echo"];
  return o;
}

class QuoteError extends Error {}

/**
 * Éléments de l'entrée comme GNU xargs : blancs et fins de ligne séparent ; `'…'` et `"…"` protègent
 * (sans échappement à l'intérieur, sur une seule ligne) ; `\` protège le caractère suivant. `lineMode`
 * (`-I`) : une ligne par élément, blancs de tête ignorés, les autres blancs gardés ; lignes vides ignorées.
 */
function splitItems(input: string, lineMode: boolean): string[] {
  const items: string[] = [];
  let cur = "";
  let has = false;
  let atLineStart = true;
  /** Prochaine fin de ligne (recherchée une fois par ligne : temps linéaire). */
  let nextNl = -1;
  const end = () => {
    if (has) items.push(cur);
    cur = "";
    has = false;
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === "\n") {
      end();
      atLineStart = true;
      continue;
    }
    if (c === " " || c === "\t") {
      if (!lineMode) end();
      else if (!atLineStart) cur += c;
      continue;
    }
    atLineStart = false;
    if (c === "'" || c === '"') {
      if (nextNl !== -1 && nextNl <= i) nextNl = -1;
      if (nextNl === -1) nextNl = input.indexOf("\n", i + 1);
      if (nextNl === -1) nextNl = input.length;
      const close = input.indexOf(c, i + 1);
      if (close === -1 || close > nextNl) {
        throw new QuoteError(`xargs: unmatched ${c === "'" ? "single" : "double"} quote; by default quotes are special to xargs unless you use the -0 option`);
      }
      cur += input.slice(i + 1, close);
      has = true;
      i = close;
      continue;
    }
    if (c === "\\" && i + 1 < input.length) {
      cur += input[++i];
      has = true;
      continue;
    }
    cur += c;
    has = true;
  }
  end();
  return items;
}

/** Éléments séparés par `delim` exactement (`-d`) ; un délimiteur final ne crée pas d'élément vide. */
function splitDelim(input: string, delim: string): string[] {
  if (input === "") return [];
  const items = input.split(delim);
  if (items[items.length - 1] === "") items.pop();
  return items;
}

const argvSize = (argv: string[]) => argv.reduce((n, a) => n + a.length + 1, 0);

function runXargs(ctx: CommandContext): CommandResult {
  const parsed = parseOptions(ctx.argv.slice(1));
  if ("exitCode" in parsed) return parsed;
  const o = parsed;
  const errors: string[] = [...o.warnings];
  const out = new TextOutput(ctx, "xargs");
  if (!chargeText(ctx, ctx.stdin.length)) return fail(textWorkNotice("xargs"));
  let items: string[];
  try {
    items = o.delim !== null ? splitDelim(ctx.stdin, o.delim) : splitItems(ctx.stdin, o.replace !== null);
  } catch (e) {
    if (!(e instanceof QuoteError)) throw e;
    return fail(e.message);
  }
  const initial = o.command;
  const baseSize = argvSize(initial);

  /**
   * Lignes de commande, construites une à une : `-I` une par élément (taille calculée avant de
   * construire), `-n N` N éléments, sinon autant que la ligne en accepte. `null` : ligne trop longue.
   */
  function* commands(): Generator<string[] | null> {
    if (o.replace !== null) {
      const r = o.replace;
      const uses = r === "" ? 0 : initial.reduce((n, a) => n + a.split(r).length - 1, 0);
      for (const item of items) {
        if (baseSize + uses * (item.length - r.length) > MAX_XARGS_LINE) {
          yield null;
          return;
        }
        yield r === "" ? [...initial] : initial.map((a) => a.split(r).join(item));
      }
      return;
    }
    const perBatch = o.maxArgs ?? Math.max(1, MAX_FILE_ARGS - (initial.length - 1));
    let cur: string[] = [];
    let size = baseSize;
    for (const item of items) {
      if (baseSize + item.length + 1 > MAX_XARGS_LINE) {
        if (cur.length > 0) yield [...initial, ...cur];
        yield null;
        return;
      }
      if (cur.length > 0 && (cur.length >= perBatch || size + item.length + 1 > MAX_XARGS_LINE)) {
        yield [...initial, ...cur];
        cur = [];
        size = baseSize;
      }
      cur.push(item);
      size += item.length + 1;
    }
    if (cur.length > 0) yield [...initial, ...cur];
    else if (items.length === 0 && !o.noRunIfEmpty) yield [...initial];
  }

  let status = 0;
  let errSize = 0;
  const addError = (m: string) => {
    if (m === "" || errSize > MAX_OUTPUT) return;
    errSize += m.length + 1;
    errors.push(m.replace(/\n$/, ""));
  };
  for (const argv of commands()) {
    // La ligne construite est bornée comme celle de GNU (`-s`), puis comptée comme un texte lu.
    if (argv === null) {
      addError("xargs: argument line too long");
      status = 1;
      break;
    }
    if (!chargeText(ctx, argvSize(argv))) {
      addError(workNotice("xargs"));
      status = 1;
      break;
    }
    const r = runChild(ctx, argv);
    if (r.kind === "stopped") {
      addError(workNotice("xargs"));
      status = 1;
      break;
    }
    if (r.kind === "deep") {
      addError(deepNotice("xargs"));
      status = 1;
      break;
    }
    if (r.kind === "missing") {
      addError(`xargs: ${argv[0]}: No such file or directory`);
      status = 127;
      break;
    }
    const res = r.result;
    if (res.stderr) addError(res.stderr);
    if (res.stdout && !out.add(res.stdout)) {
      if (out.stopped) status = 1;
      break;
    }
    if (res.exitCode === 255) {
      addError(`xargs: ${argv[0]}: exited with status 255; aborting`);
      status = 124;
      break;
    }
    if (res.exitCode !== 0) status = 123;
  }
  return { stdout: out.text(), stderr: [...errors, ...out.notice()].join("\n"), exitCode: status };
}

const xargs: Command = {
  name: "xargs",
  summary: "Lance une commande avec, comme arguments, les éléments lus sur l'entrée (find … | xargs rm).",
  manual: {
    synopsis: ["commande | xargs [-r] [-n n] [-I {}] [-d sep] [commande [argument...]]"],
    description: [
      "xargs transforme une liste (la sortie de find, ls, cat…) en arguments d'une autre commande. Sans commande, xargs utilise echo.",
      "Les éléments sont séparés par des espaces ou des retours à la ligne ; '…' et \"…\" les protègent. La commande s'exécute avec tes droits ; les commandes interactives (ssh, su…) y sont refusées.",
    ],
    options: [
      ["-n n", "n éléments au plus par commande (aussi --max-args=n)."],
      ["-I {}", "une commande par ligne ; {} y est remplacé par la ligne (aussi --replace)."],
      ["-d sep", "séparateur exact, par exemple -d '\\n' : une ligne est un élément, espaces compris (aussi --delimiter=sep)."],
      ["-r", "ne lance rien si l'entrée est vide (aussi --no-run-if-empty)."],
    ],
    notSimulated: "-0 (et find -print0), -P, -p, -L, -s, -t, -a.",
    examples: [
      ["find /tmp -name '*.tmp' | xargs rm -f", "supprime les fichiers trouvés."],
      ["find /var/log -name '*.log' | xargs grep -l Failed", "les journaux qui contiennent Failed."],
      ["cat ips.txt | xargs -n 1 ping -c 1", "un ping par adresse de la liste."],
    ],
    seeAlso: ["find", "for"],
  },
  run: runXargs,
};

export const xargsCommands: Command[] = [xargs];
