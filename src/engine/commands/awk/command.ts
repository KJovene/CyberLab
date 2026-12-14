import { VfsError, vfsMessage } from "../../world/vfs";
import { unsupportedOption } from "../fs";
import { RegexAbort } from "../regex";
import { chargeText, readFile, textWorkNotice } from "../textio";
import type { Command, CommandContext, CommandResult } from "../types";
import { AwkError, AwkHalt, Interp, MAX_AWK_PROGRAM, type AwkOptions } from "./interp";
import { AwkSyntaxError, unescapeAwk } from "./lexer";
import { AwkUnsupported, parseProgram, type Item } from "./parser";

/** Commande `awk` : options (`-F`, `-v`, `-f`), analyse du programme, exécution par l'interpréteur. */

const USAGE = "Usage: awk [POSIX or GNU style options] -f progfile [--] file ...\nUsage: awk [POSIX or GNU style options] [--] 'program' file ...";

/** Message de gawk pour une erreur de syntaxe : la ligne du programme et un `^` sous l'erreur. */
function syntaxMessage(src: string, e: AwkSyntaxError): string {
  const before = src.slice(0, e.pos);
  const lineNo = before.split("\n").length;
  const lineStart = before.lastIndexOf("\n") + 1;
  const lineEnd = src.indexOf("\n", e.pos);
  const text = src.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  const col = e.pos - lineStart;
  const prefix = `awk: cmd. line:${lineNo}: `;
  if (e.message !== "syntax error") return `${prefix}${e.message}`;
  return `${prefix}${text}\n${prefix}${" ".repeat(Math.max(0, col))}^ syntax error`;
}

function parseArgs(ctx: CommandContext): { o: AwkOptions; progFiles: string[] } | CommandResult {
  const args = ctx.argv.slice(1);
  const o: AwkOptions = { program: "", assigns: [], fs: null, operands: [] };
  const progFiles: string[] = [];
  let i = 0;
  const value = (a: string): string | null => (a.length > 2 ? a.slice(2) : (args[++i] ?? null));
  const missing = (flag: string): CommandResult => ({ stdout: "", stderr: `awk: option requires an argument -- ${flag}\n${USAGE}`, exitCode: 2 });
  const setFs = (v: string) => {
    o.fs = v === "t" ? "\t" : unescapeAwk(v);
  };
  const addAssign = (v: string): CommandResult | null => {
    const eq = v.indexOf("=");
    if (eq <= 0 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.slice(0, eq))) {
      return { stdout: "", stderr: `awk: \`${v}' argument to \`-v' not in \`var=value' form\n${USAGE}`, exitCode: 2 };
    }
    o.assigns.push([v.slice(0, eq), v.slice(eq + 1)]);
    return null;
  };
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
      const v = eq === -1 ? args[++i] : a.slice(eq + 1);
      if (!["--field-separator", "--assign", "--file"].includes(name)) return unsupportedOption("awk", name);
      if (v === undefined) return missing(name);
      if (name === "--field-separator") setFs(v);
      else if (name === "--assign") {
        const err = addAssign(v);
        if (err) return err;
      } else progFiles.push(v);
      continue;
    }
    const flag = a[1];
    if (flag === "F" || flag === "v" || flag === "f") {
      const v = value(a);
      if (v === null) return missing(flag);
      if (flag === "F") setFs(v);
      else if (flag === "v") {
        const err = addAssign(v);
        if (err) return err;
      } else progFiles.push(v);
      continue;
    }
    return unsupportedOption("awk", `-${flag}`);
  }
  if (progFiles.length === 0) {
    if (i >= args.length) return { stdout: "", stderr: USAGE, exitCode: 2 };
    o.program = args[i++];
  }
  o.operands = args.slice(i);
  return { o, progFiles };
}

function runAwk(ctx: CommandContext): CommandResult {
  const parsed = parseArgs(ctx);
  if ("exitCode" in parsed) return parsed;
  const { o, progFiles } = parsed;
  if (progFiles.length > 0) {
    const parts: string[] = [];
    for (const f of progFiles) {
      try {
        parts.push(readFile(ctx, f).content);
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        return { stdout: "", stderr: `awk: fatal: can't open source file \`${f}' for reading: ${vfsMessage(e.code)}`, exitCode: 2 };
      }
    }
    o.program = parts.join("\n");
  }
  if (o.program.length > MAX_AWK_PROGRAM) return { stdout: "", stderr: `awk: (CyberLab) programme limité à ${MAX_AWK_PROGRAM} caractères`, exitCode: 2 };
  if (!chargeText(ctx, o.program.length)) return { stdout: "", stderr: textWorkNotice("awk"), exitCode: 2 };
  let items: Item[];
  try {
    items = parseProgram(o.program);
  } catch (e) {
    if (e instanceof AwkSyntaxError) return { stdout: "", stderr: syntaxMessage(o.program, e), exitCode: e.message.startsWith("fatal:") ? 2 : 1 };
    if (e instanceof AwkUnsupported) return { stdout: "", stderr: e.message, exitCode: 2 };
    throw e;
  }
  const interp = new Interp(ctx, items);
  let errorCode: number | null = null;
  try {
    interp.run(o);
  } catch (e) {
    if (e instanceof AwkError) {
      interp.errors.push(e.message);
      errorCode = e.code;
    } else if (e instanceof RegexAbort) {
      interp.errors.push(e.stopped ? e.message : `awk: ${e.message}`);
      errorCode = 2;
    } else if (!(e instanceof AwkHalt)) throw e;
  }
  const errors = [...interp.errors, ...interp.out.notice()];
  const exitCode = errorCode ?? (interp.out.stopped ? 2 : (interp.exitCode ?? 0));
  return { stdout: interp.out.text(), stderr: errors.join("\n"), exitCode };
}

export const awk: Command = {
  name: "awk",
  summary: "Traite un texte colonne par colonne (extraire, filtrer, compter, additionner).",
  manual: {
    synopsis: ["awk [-F sep] [-v nom=valeur] 'programme' [fichier...]", "awk [-F sep] -f fichier-programme [fichier...]"],
    description: [
      "awk découpe chaque ligne en colonnes et agit dessus : $1, $2… sont les colonnes, $0 la ligne entière, NF le nombre de colonnes, NR le numéro de ligne. Un programme est une suite de « motif { action } ».",
      "Motifs : /regex/, une condition ($3 >= 1000, NR%2==0), BEGIN (avant la première ligne), END (après la dernière), a,b (plage). Actions : print, printf, variables, tableaux (c[$1]++), if/else, while, for, for (k in tableau), next, exit. Fonctions : length, substr, index, split, tolower, toupper, sprintf, sub, gsub, match, int.",
      "Dans CyberLab, un programme fait au plus 1 000 000 instructions.",
    ],
    options: [
      ["-F sep", "séparateur de colonnes (les blancs par défaut ; aussi --field-separator=sep)."],
      ["-v nom=valeur", "définit une variable avant de commencer (aussi --assign)."],
      ["-f fichier", "lit le programme dans un fichier (aussi --file)."],
    ],
    notSimulated: "getline, system(), les fonctions définies (function), print > fichier et print | commande, rand().",
    examples: [
      ["awk -F: '{print $1}' /etc/passwd", "le nom de chaque compte."],
      ["awk -F: '$3 >= 1000 {print $1}' /etc/passwd", "les comptes des vrais utilisateurs."],
      ["awk -F: '$7 ~ /bash/' /etc/passwd", "les comptes qui ont un shell bash."],
      ["awk '{s += $2} END {print s}' notes.txt", "la somme de la 2e colonne."],
      ["awk 'NR%2==0' /etc/passwd", "une ligne sur deux."],
    ],
    seeAlso: ["cut", "sed", "grep", "sort"],
  },
  run: runAwk,
};

export const awkCommands: Command[] = [awk];
