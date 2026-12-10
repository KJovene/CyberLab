import { VfsError, vfsMessage } from "../world/vfs";
import { lines, tools } from "./fileutil";
import { missingOperand, parseOptions, q, unsupportedOption } from "./fs";
import { checkBudget, MAX_FILE_ARGS, MAX_OUTPUT, tooManyArgs } from "./limits";
import {
  chargeText,
  extraOperand,
  fromBytes,
  joinLines,
  outputFull,
  readFile,
  readInputs,
  splitLines,
  textResult,
  textWorkNotice,
  toBytes,
  unescapeC,
  usageError,
} from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * Outils de texte de GNU coreutils et util-linux : `wc`, `sort`, `uniq`, `cut`, `tr`, `tee`, `rev`, `nl`,
 * `column -t`, `seq`, `paste`, `comm`, `strings`, `xxd` (`split` : non simulé). Locale `C.UTF-8` (celle
 * du shell) : comparaisons octet par octet, classes de caractères ASCII. Lecture par `readInputs`
 * (identité du shell, `file_read`, travail de la ligne) ; chaque boucle sur les lignes contrôle le
 * budget de rejeu.
 */

/** Contrôle du budget de rejeu toutes les `BUDGET_EVERY` lignes d'une boucle. */
const BUDGET_EVERY = 1024;
const tick = (ctx: CommandContext, i: number) => {
  if (i % BUDGET_EVERY === 0) checkBudget(ctx);
};

/** Pli ASCII en majuscules (locale C) : `sort -f`, `uniq -i`. */
const foldUpper = (s: string) => s.replace(/[a-z]+/g, (m) => m.toUpperCase());

/** Comparaison octet par octet (ordre des points de code ; locale C.UTF-8). */
const cmpBytes = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ———————————————————————————————————————— wc

/** Octets UTF-8 d'un texte, sans l'encoder. */
function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

interface WcCounts {
  l: number;
  w: number;
  m: number;
  c: number;
}

function wcCount(s: string): WcCounts {
  let l = 0;
  let w = 0;
  let m = 0;
  let inWord = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 10) l++;
    // Une paire de substitution est un seul caractère.
    if (!(c >= 0xdc00 && c <= 0xdfff)) m++;
    const space = c === 32 || (c >= 9 && c <= 13);
    if (space) inWord = false;
    else if (!inWord) {
      inWord = true;
      w++;
    }
  }
  return { l, w, m, c: utf8Length(s) };
}

const wc: Command = {
  name: "wc",
  summary: "Compte les lignes, les mots et les octets.",
  manual: lines([
    "wc [-l] [-w] [-c] [-m] [fichier...]",
    "",
    "À quoi ça sert : compter. Sans option : lignes, mots, octets.",
    "",
    "Options :",
    "  -l  nombre de lignes          Exemple : wc -l /etc/passwd",
    "  -w  nombre de mots",
    "  -c  nombre d'octets ; -m : nombre de caractères (un accent compte 2 octets mais 1 caractère)",
    "",
    "Avec plusieurs fichiers, une dernière ligne « total » fait la somme.",
    "Exemples :",
    "  wc -l *.log                  lignes de chaque journal, et le total",
    "  grep -c ERROR app.log        (grep -c compte aussi les lignes trouvées)",
    "  cat access.log | wc -l       compte les lignes reçues par un pipe",
  ]),
  run(ctx) {
    const o = parseOptions("wc", ctx.argv.slice(1), { flags: "lwcm", long: { "--lines": "l", "--words": "w", "--bytes": "c", "--chars": "m" } });
    if ("exitCode" in o) return o;
    if (o.operands.length > MAX_FILE_ARGS) return tooManyArgs("wc");
    const shown = (["l", "w", "m", "c"] as const).filter((k) => o.flags.has(k));
    if (shown.length === 0) shown.push("l", "w", "c");
    const { vfs, cred, abs } = tools(ctx);
    const names = o.operands.length > 0 ? o.operands : ["-"];
    // Largeur des colonnes, comme coreutils : chiffres de la taille cumulée des fichiers ordinaires,
    // au moins 7 si une entrée n'en est pas un (tube, dossier) ; 1 pour un seul nombre d'un seul fichier.
    const stats = names.map((n) => (n === "-" ? "pipe" : vfs.stat(abs(n), cred)));
    let width = 1;
    if (!(names.length === 1 && shown.length === 1) && stats[0] !== null) {
      let min = 1;
      let total = 0;
      for (const st of stats) {
        if (st === null) continue;
        if (st === "pipe" || st.kind !== "file" || st.device) min = 7;
        else total += st.size;
      }
      width = Math.max(String(total).length, min);
    }
    const rows: string[] = [];
    const errors: string[] = [];
    const sum: WcCounts = { l: 0, w: 0, m: 0, c: 0 };
    const row = (n: WcCounts, label: string | null) => rows.push(`${shown.map((k) => String(n[k]).padStart(width, " ")).join(" ")}${label === null ? "" : ` ${label}`}`);
    let stdinUsed = false;
    for (const name of names) {
      checkBudget(ctx);
      let content: string;
      if (name === "-") {
        content = stdinUsed ? "" : ctx.stdin;
        stdinUsed = true;
      } else {
        try {
          content = readFile(ctx, name).content;
        } catch (e) {
          if (!(e instanceof VfsError)) throw e;
          errors.push(`wc: ${name}: ${vfsMessage(e.code)}`);
          // Un dossier s'ouvre mais ne se lit pas : coreutils affiche quand même sa ligne de zéros.
          if (e.code === "EISDIR") row({ l: 0, w: 0, m: 0, c: 0 }, name);
          continue;
        }
      }
      if (!chargeText(ctx, content.length)) return textResult(rows.length > 0 ? joinLines(rows) : "", [...errors, textWorkNotice("wc")]);
      const n = wcCount(content);
      for (const k of ["l", "w", "m", "c"] as const) sum[k] += n[k];
      row(n, o.operands.length > 0 ? name : null);
    }
    if (names.length > 1) row(sum, "total");
    return textResult(joinLines(rows), errors);
  },
};

// ———————————————————————————————————————— sort

interface KeyOpts {
  numeric: boolean;
  human: boolean;
  reverse: boolean;
  fold: boolean;
  blanks: boolean;
}

interface SortKey extends KeyOpts {
  /** Champ et caractère de début (0-based). */
  sword: number;
  schar: number;
  /** Champ de fin (0-based) et caractère (1-based, 0 = fin du champ) ; `eword` absent : fin de ligne. */
  eword?: number;
  echar: number;
  /** Blancs ignorés avant le caractère de fin (`b` après POS2). */
  eblanks: boolean;
}

const isBlank = (c: string | undefined) => c === " " || c === "\t";

/** Début d'une clé (`begfield` de coreutils). */
function keyStart(line: string, key: SortKey, tab: string | null): number {
  const lim = line.length;
  let p = 0;
  let sword = key.sword;
  if (tab !== null) {
    while (p < lim && sword-- > 0) {
      while (p < lim && line[p] !== tab) p++;
      if (p < lim) p++;
    }
  } else {
    while (p < lim && sword-- > 0) {
      while (p < lim && isBlank(line[p])) p++;
      while (p < lim && !isBlank(line[p])) p++;
    }
  }
  if (key.blanks) while (p < lim && isBlank(line[p])) p++;
  return Math.min(lim, p + key.schar);
}

/** Fin d'une clé (`limfield` de coreutils). */
function keyEnd(line: string, key: SortKey, tab: string | null): number {
  const lim = line.length;
  if (key.eword === undefined) return lim;
  let eword = key.echar === 0 ? key.eword + 1 : key.eword;
  let p = 0;
  if (tab !== null) {
    while (p < lim && eword-- > 0) {
      while (p < lim && line[p] !== tab) p++;
      if (p < lim && (eword > 0 || key.echar !== 0)) p++;
    }
  } else {
    while (p < lim && eword-- > 0) {
      while (p < lim && isBlank(line[p])) p++;
      while (p < lim && !isBlank(line[p])) p++;
    }
  }
  if (key.echar !== 0) {
    if (key.eblanks) while (p < lim && isBlank(line[p])) p++;
    p = Math.min(lim, p + key.echar);
  }
  return p;
}

/** Nombre de `sort -n` : signe, partie entière sans zéros de tête, partie décimale sans zéros de fin. */
interface Num {
  neg: boolean;
  int: string;
  frac: string;
}

function parseNum(s: string): { num: Num; rest: string } {
  const m = /^[ \t]*(-?)(\d*)(?:\.(\d*))?/.exec(s)!;
  const int = m[2].replace(/^0+/, "");
  const frac = (m[3] ?? "").replace(/0+$/, "");
  const zero = int === "" && frac === "";
  return { num: { neg: m[1] === "-" && !zero, int, frac }, rest: s.slice(m[0].length) };
}

function cmpNum(a: Num, b: Num): number {
  if (a.neg !== b.neg) return a.neg ? -1 : 1;
  const sign = a.neg ? -1 : 1;
  if (a.int.length !== b.int.length) return sign * (a.int.length - b.int.length);
  if (a.int !== b.int) return sign * cmpBytes(a.int, b.int);
  return sign * cmpBytes(a.frac, b.frac);
}

const HUMAN_UNITS = "KMGTPEZYRQ";

/** Clé précalculée d'une ligne pour une clé de tri. */
type KeyValue = string | { num: Num; unit: number };

function keyValue(text: string, k: KeyOpts): KeyValue {
  if (k.numeric || k.human) {
    const { num, rest } = parseNum(text);
    let unit = 0;
    if (k.human) {
      const c = rest[0];
      const u = c === undefined ? 0 : c === "k" ? 1 : HUMAN_UNITS.indexOf(c) + 1;
      unit = (num.neg ? -1 : 1) * u;
    }
    return { num, unit };
  }
  return k.fold ? foldUpper(text) : text;
}

function cmpKey(a: KeyValue, b: KeyValue): number {
  if (typeof a === "string") return cmpBytes(a, b as string);
  const bb = b as { num: Num; unit: number };
  if (a.unit !== bb.unit) return a.unit - bb.unit;
  return cmpNum(a.num, bb.num);
}

/** `-k F[.C][opts][,F[.C][opts]]` ; `null` si la spécification est invalide. */
function parseKey(spec: string, global: KeyOpts): SortKey | null {
  const m = /^(\d+)(?:\.(\d+))?([bfhnr]*)(?:,(\d+)(?:\.(\d+))?([bfhnr]*))?$/.exec(spec);
  if (!m) return null;
  const sword = Number(m[1]) - 1;
  const schar = m[2] === undefined ? 0 : Number(m[2]) - 1;
  if (sword < 0 || schar < 0) return null;
  const optsText = (m[3] ?? "") + (m[6] ?? "");
  const own = optsText.replace(/b/g, "") !== "";
  const base: KeyOpts = own ? { numeric: false, human: false, reverse: false, fold: false, blanks: false } : { ...global };
  for (const ch of optsText) {
    if (ch === "n") base.numeric = true;
    if (ch === "h") base.human = true;
    if (ch === "r") base.reverse = true;
    if (ch === "f") base.fold = true;
  }
  const key: SortKey = { ...base, blanks: (m[3] ?? "").includes("b") || (!own && global.blanks), sword, schar, echar: 0, eblanks: (m[6] ?? "").includes("b") || (!own && global.blanks) };
  if (m[4] !== undefined) {
    const eword = Number(m[4]) - 1;
    if (eword < 0) return null;
    key.eword = eword;
    key.echar = m[5] === undefined ? 0 : Number(m[5]);
  }
  return key;
}

const sort: Command = {
  name: "sort",
  summary: "Trie les lignes d'un texte.",
  manual: lines([
    "sort [options] [fichier...]",
    "",
    "À quoi ça sert : trier des lignes (ordre des caractères par défaut).",
    "",
    "Options :",
    "  -n        tri numérique (10 après 9)           Exemple : sort -n tailles.txt",
    "  -r        ordre inverse                        Exemple : sort -rn compte.txt",
    "  -u        une seule fois chaque ligne (ou clé) identique",
    "  -k N      trie sur le champ N (-k 2,2 : seulement le champ 2 ; -k 3n : numérique)",
    "  -t c      séparateur de champs (défaut : les blancs)   Exemple : sort -t: -k3 -n /etc/passwd",
    "  -h        tailles lisibles (2K < 1M < 3G), comme du -h",
    "  -f        ignore la casse ; -b : ignore les blancs en tête ; -s : tri stable",
    "",
    "Recette classique pour compter : sort | uniq -c | sort -rn",
    "Exemple : cut -d' ' -f1 access.log | sort | uniq -c | sort -rn | head -3",
    "Non simulés : -V (versions), -o (fichier de sortie : utilise > fichier), -M, -R.",
  ]),
  run(ctx) {
    const g: KeyOpts = { numeric: false, human: false, reverse: false, fold: false, blanks: false };
    let unique = false;
    let stable = false;
    let tab: string | null = null;
    const keySpecs: string[] = [];
    const files: string[] = [];
    const args = ctx.argv.slice(1);
    const flags: Record<string, () => void> = {
      n: () => (g.numeric = true),
      h: () => (g.human = true),
      r: () => (g.reverse = true),
      f: () => (g.fold = true),
      b: () => (g.blanks = true),
      u: () => (unique = true),
      s: () => (stable = true),
    };
    const long: Record<string, string> = {
      "--numeric-sort": "n",
      "--human-numeric-sort": "h",
      "--reverse": "r",
      "--ignore-case": "f",
      "--ignore-leading-blanks": "b",
      "--unique": "u",
      "--stable": "s",
    };
    const setTab = (v: string): CommandResult | null => {
      if (v === "") return { stdout: "", stderr: "sort: empty tab", exitCode: 2 };
      if ([...v].length > 1) return { stdout: "", stderr: `sort: multi-character tab ${q(v)}`, exitCode: 2 };
      tab = v;
      return null;
    };
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "--") {
        files.push(...args.slice(i + 1));
        break;
      }
      if (a.startsWith("--")) {
        const eq = a.indexOf("=");
        const name = eq === -1 ? a : a.slice(0, eq);
        if (eq === -1 && long[a]) flags[long[a]]();
        else if (name === "--key" || name === "--field-separator") {
          const v = eq === -1 ? args[++i] : a.slice(eq + 1);
          if (v === undefined) return { stdout: "", stderr: `sort: option '${name}' requires an argument\nTry 'sort --help' for more information.`, exitCode: 2 };
          if (name === "--key") keySpecs.push(v);
          else {
            const err = setTab(v);
            if (err) return err;
          }
        } else return unsupportedOption("sort", name);
        continue;
      }
      if (!a.startsWith("-") || a === "-") {
        files.push(a);
        continue;
      }
      for (let j = 1; j < a.length; j++) {
        const ch = a[j];
        if (ch === "k" || ch === "t") {
          const v = j + 1 < a.length ? a.slice(j + 1) : args[++i];
          if (v === undefined) return { stdout: "", stderr: `sort: option requires an argument -- '${ch}'\nTry 'sort --help' for more information.`, exitCode: 2 };
          if (ch === "k") keySpecs.push(v);
          else {
            const err = setTab(v);
            if (err) return err;
          }
          break;
        }
        if (!flags[ch]) return unsupportedOption("sort", `-${ch}`);
        flags[ch]();
      }
    }
    const keys: SortKey[] = [];
    for (const spec of keySpecs) {
      const k = parseKey(spec, g);
      if (!k) return { stdout: "", stderr: `sort: invalid field specification ${q(spec)}`, exitCode: 2 };
      keys.push(k);
    }
    if (keys.length === 0) keys.push({ ...g, sword: 0, schar: 0, echar: 0, eblanks: g.blanks });
    const whole = keySpecs.length === 0;
    // coreutils vérifie que chaque fichier est lisible avant de trier : la première erreur arrête tout.
    const read = readInputs("sort", ctx, files, {
      fatal: true,
      error: (name, e) => `sort: ${e.code === "EISDIR" ? "read failed" : "cannot read"}: ${name}: ${vfsMessage(e.code)}`,
    });
    if ("exitCode" in read) return read;
    if (read.failed) return textResult("", read.errors, 2);
    const all: string[] = [];
    for (const inp of read.inputs) for (const l of splitLines(inp.content)) all.push(l);
    // Clés précalculées (une fois par ligne), puis tri stable de JavaScript sur les indices.
    const values = all.map((line, i) => {
      tick(ctx, i);
      return keys.map((k) => {
        if (whole) {
          const text = k.blanks ? line.replace(/^[ \t]+/, "") : line;
          return keyValue(text, k);
        }
        const s = keyStart(line, k, tab);
        const e = keyEnd(line, k, tab);
        return keyValue(e > s ? line.slice(s, e) : "", k);
      });
    });
    const cmpKeys = (x: number, y: number) => {
      for (let k = 0; k < keys.length; k++) {
        const c = cmpKey(values[x][k], values[y][k]);
        if (c !== 0) return keys[k].reverse ? -c : c;
      }
      return 0;
    };
    const order = all.map((_, i) => i);
    checkBudget(ctx);
    order.sort((x, y) => {
      const c = cmpKeys(x, y);
      if (c !== 0 || stable || unique) return c;
      // Dernier recours : la ligne entière, octet par octet (inversée avec -r).
      const d = cmpBytes(all[x], all[y]);
      return g.reverse ? -d : d;
    });
    checkBudget(ctx);
    const out: string[] = [];
    let prev = -1;
    for (const i of order) {
      if (unique && prev !== -1 && cmpKeys(prev, i) === 0) continue;
      out.push(all[i]);
      prev = i;
    }
    return textResult(joinLines(out), read.errors);
  },
};

// ———————————————————————————————————————— uniq

const uniq: Command = {
  name: "uniq",
  summary: "Fusionne les lignes identiques qui se suivent (souvent après sort).",
  manual: lines([
    "uniq [-c] [-d] [-u] [-i] [fichier]",
    "",
    "À quoi ça sert : garder une seule fois les lignes identiques QUI SE SUIVENT.",
    "C'est pourquoi on trie d'abord : sort | uniq.",
    "",
    "Options :",
    "  -c  préfixe chaque ligne par son nombre d'apparitions   Exemple : sort ips.txt | uniq -c",
    "  -d  seulement les lignes répétées",
    "  -u  seulement les lignes jamais répétées",
    "  -i  ignore la casse",
    "",
    "Recette : sort access.log | uniq -c | sort -rn  (les lignes les plus fréquentes en premier)",
    "Non simulés : -f, -s, -w, et le fichier de sortie en second argument (utilise > fichier).",
  ]),
  run(ctx) {
    const o = parseOptions("uniq", ctx.argv.slice(1), {
      flags: "cdui",
      long: { "--count": "c", "--repeated": "d", "--unique": "u", "--ignore-case": "i" },
    });
    if ("exitCode" in o) return o;
    if (o.operands.length > 2) return extraOperand("uniq", o.operands[2]);
    if (o.operands.length === 2) {
      return { stdout: "", stderr: "uniq: (CyberLab) le fichier de sortie en second argument n'est pas simulé : utilise « uniq entrée > sortie ».", exitCode: 1 };
    }
    const read = readInputs("uniq", ctx, o.operands, { fatal: true });
    if ("exitCode" in read) return read;
    if (read.failed) return textResult("", read.errors, 1);
    const ls = splitLines(read.inputs[0].content);
    const fold = o.flags.has("i");
    const keyOf = (s: string) => (fold ? foldUpper(s) : s);
    const out: string[] = [];
    const flush = (line: string, n: number) => {
      if (o.flags.has("d") && n < 2) return;
      if (o.flags.has("u") && n > 1) return;
      out.push(o.flags.has("c") ? `${String(n).padStart(7, " ")} ${line}` : line);
    };
    let i = 0;
    while (i < ls.length) {
      tick(ctx, i);
      const k = keyOf(ls[i]);
      let j = i + 1;
      while (j < ls.length && keyOf(ls[j]) === k) j++;
      flush(ls[i], j - i);
      i = j;
    }
    return textResult(joinLines(out), read.errors);
  },
};

// ———————————————————————————————————————— cut

type Range = { lo: number; hi: number };

/** Liste de `cut` (`1,3-5,7-`) ; message d'erreur de coreutils sinon. */
function parseList(list: string, kind: "f" | "b"): Range[] | string {
  const ranges: Range[] = [];
  for (const part of list.split(",")) {
    const m = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!m || (m[1] === "" && m[3] === "" && m[2] === "") || part === "-") {
      return kind === "f" ? `invalid field value ${q(part)}` : `invalid byte or character range`;
    }
    const lo = m[1] === "" ? 1 : Number(m[1]);
    const hi = m[2] === "" ? lo : m[3] === "" ? Infinity : Number(m[3]);
    if (lo === 0 || hi === 0) return "fields and positions are numbered from 1";
    if (hi < lo) return "invalid decreasing range";
    ranges.push({ lo, hi });
  }
  return ranges;
}

const cut: Command = {
  name: "cut",
  summary: "Extrait des colonnes (champs, caractères) de chaque ligne.",
  manual: lines([
    "cut -d SÉP -f LISTE [fichier...]   ou   cut -c LISTE [fichier...]",
    "",
    "À quoi ça sert : garder seulement certaines colonnes de chaque ligne.",
    "",
    "Options :",
    "  -d c      séparateur des champs (une tabulation par défaut)",
    "  -f LISTE  champs à garder : 1   1,7   2-4   3-  (du 3e à la fin)",
    "            Exemple : cut -d: -f1,7 /etc/passwd   (nom et shell de chaque compte)",
    "  -c LISTE  caractères à garder (dans coreutils, -c compte des octets, comme -b)",
    "            Exemple : cut -c1-8 fichier",
    "  -s        ignore les lignes sans séparateur",
    "  --complement            garde tout SAUF la liste",
    "  --output-delimiter=STR  séparateur des champs affichés",
    "",
    "Attention : cut ne fusionne pas les espaces successifs (pour des colonnes alignées, préfère awk).",
  ]),
  run(ctx) {
    const o = parseOptions("cut", ctx.argv.slice(1), {
      flags: "sn",
      valued: "bcfd",
      long: {
        "--bytes=": "b",
        "--characters=": "c",
        "--fields=": "f",
        "--delimiter=": "d",
        "--only-delimited": "s",
        "--complement": "C",
        "--output-delimiter=": "o",
      },
    });
    if ("exitCode" in o) return o;
    const lists = (["b", "c", "f"] as const).filter((k) => o.values.has(k));
    if (lists.length === 0) return usageError("cut", "you must specify a list of bytes, characters, or fields");
    if (lists.length > 1) return usageError("cut", "only one type of list may be specified");
    const kind = lists[0];
    const delim = o.values.get("d");
    if (delim !== undefined && kind !== "f") return usageError("cut", "an input delimiter may be specified only when operating on fields");
    if (o.flags.has("s") && kind !== "f") return usageError("cut", "suppressing non-delimited lines makes sense\n\tonly when operating on fields");
    if (delim !== undefined && [...delim].length !== 1) return usageError("cut", "the delimiter must be a single character");
    const ranges = parseList(o.values.get(kind)!, kind === "f" ? "f" : "b");
    if (typeof ranges === "string") return usageError("cut", ranges);
    const complement = o.flags.has("C");
    const wanted = (i: number) => ranges.some((r) => i >= r.lo && i <= r.hi) !== complement;
    const d = delim ?? "\t";
    const outDelim = o.values.get("o");
    const read = readInputs("cut", ctx, o.operands);
    if ("exitCode" in read) return read;
    const out: string[] = [];
    let n = 0;
    for (const inp of read.inputs) {
      for (const line of splitLines(inp.content)) {
        tick(ctx, n++);
        if (kind === "f") {
          if (!line.includes(d)) {
            if (!o.flags.has("s")) out.push(line);
            continue;
          }
          out.push(line.split(d).filter((_, i) => wanted(i + 1)).join(outDelim ?? d));
          continue;
        }
        // -b et -c : octets (coreutils ne gère pas les caractères multioctets).
        const bytes = toBytes(line);
        const pieces: Uint8Array[] = [];
        let start = -1;
        for (let i = 0; i <= bytes.length; i++) {
          const keep = i < bytes.length && wanted(i + 1);
          if (keep && start === -1) start = i;
          if (!keep && start !== -1) {
            pieces.push(bytes.subarray(start, i));
            start = -1;
          }
        }
        out.push(pieces.map(fromBytes).join(outDelim ?? ""));
      }
    }
    return textResult(joinLines(out), read.errors);
  },
};

// ———————————————————————————————————————— tr

const CLASS_TESTS: Record<string, (b: number) => boolean> = {
  alnum: (b) => (b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122),
  alpha: (b) => (b >= 65 && b <= 90) || (b >= 97 && b <= 122),
  blank: (b) => b === 9 || b === 32,
  cntrl: (b) => b < 32 || b === 127,
  digit: (b) => b >= 48 && b <= 57,
  graph: (b) => b >= 33 && b <= 126,
  lower: (b) => b >= 97 && b <= 122,
  print: (b) => b >= 32 && b <= 126,
  punct: (b) => b >= 33 && b <= 126 && !((b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122)),
  space: (b) => (b >= 9 && b <= 13) || b === 32,
  upper: (b) => b >= 65 && b <= 90,
  xdigit: (b) => (b >= 48 && b <= 57) || (b >= 65 && b <= 70) || (b >= 97 && b <= 102),
};

const classBytes = (name: string) => Array.from({ length: 256 }, (_, b) => b).filter(CLASS_TESTS[name]);

class TrError extends Error {}

/** Ensemble de `tr` développé en octets ; `classes` : classes rencontrées ; `fill` : `[c*]` de SET2. */
function parseSet(spec: string, isSet2: boolean): { bytes: number[]; classes: string[]; fill: { at: number; byte: number } | null } {
  const bytes: number[] = [];
  const classes: string[] = [];
  let fill: { at: number; byte: number } | null = null;
  // Caractères avec leurs échappements résolus ; `lit` : protégé par `\` (jamais un opérateur).
  const chars: { b: number[]; lit: boolean; raw: string }[] = [];
  for (let i = 0; i < spec.length; ) {
    const cp = spec.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    if (ch === "\\" && i + 1 < spec.length) {
      let j = i + 1;
      let esc = spec[j];
      if (/[0-7]/.test(esc)) {
        while (esc.length < 3 && /[0-7]/.test(spec[j + 1] ?? "")) esc += spec[++j];
        chars.push({ b: [parseInt(esc, 8) & 0xff], lit: true, raw: `\\${esc}` });
      } else {
        const text = unescapeC(`\\${esc}`);
        chars.push({ b: [...toBytes(text)], lit: true, raw: `\\${esc}` });
      }
      i = j + 1;
      continue;
    }
    chars.push({ b: [...toBytes(ch)], lit: false, raw: ch });
    i += ch.length;
  }
  for (let k = 0; k < chars.length; k++) {
    const c = chars[k];
    if (!c.lit && c.raw === "[") {
      // Les constructions `[:classe:]`, `[=c=]`, `[c*n]` tiennent en quelques caractères.
      const text = chars.slice(k, k + 16).map((x) => (x.lit ? "\u0000" : x.raw)).join("");
      const cls = /^\[:([a-z]+):\]/.exec(text);
      if (cls && CLASS_TESTS[cls[1]]) {
        classes.push(cls[1]);
        bytes.push(...classBytes(cls[1]));
        k += cls[0].length - 1;
        continue;
      }
      if (cls) throw new TrError(`invalid character class ${q(cls[1])}`);
      const eq = k + 4 < chars.length && chars[k + 1].raw === "=" && chars[k + 3].raw === "=" && chars[k + 4].raw === "]";
      if (eq && !chars[k + 1].lit && !chars[k + 3].lit) {
        bytes.push(...chars[k + 2].b);
        k += 4;
        continue;
      }
      // `[c*n]` / `[c*]` : seulement dans SET2.
      if (k + 3 < chars.length && !chars[k + 2].lit && chars[k + 2].raw === "*") {
        let j = k + 3;
        let digits = "";
        while (j < chars.length && /^[0-9]$/.test(chars[j].raw) && !chars[j].lit) digits += chars[j++].raw;
        if (j < chars.length && chars[j].raw === "]" && !chars[j].lit) {
          if (!isSet2) throw new TrError("the [c*] repeat construct may not appear in string1");
          const byte = chars[k + 1].b[0];
          const n = digits === "" ? 0 : digits.startsWith("0") ? parseInt(digits, 8) : Number(digits);
          if (n === 0) {
            if (fill) throw new TrError("only one [c*] repeat construct may appear in string2");
            fill = { at: bytes.length, byte };
          } else bytes.push(...Array(Math.min(n, 65536)).fill(byte));
          k = j;
          continue;
        }
      }
    }
    // Plage `a-z`.
    if (k + 2 < chars.length && !chars[k + 1].lit && chars[k + 1].raw === "-") {
      const lo = c.b[c.b.length - 1];
      const hi = chars[k + 2].b[0];
      if (hi < lo) throw new TrError(`range-endpoints of ${q(`${c.raw}-${chars[k + 2].raw}`)} are in reverse collating sequence order`);
      bytes.push(...c.b.slice(0, -1));
      for (let b = lo; b <= hi; b++) bytes.push(b);
      bytes.push(...chars[k + 2].b.slice(1));
      k += 2;
      continue;
    }
    bytes.push(...c.b);
  }
  return { bytes, classes, fill };
}

const tr: Command = {
  name: "tr",
  summary: "Remplace ou supprime des caractères (entrée par un pipe).",
  manual: lines([
    "tr [-c] [-d] [-s] ENSEMBLE1 [ENSEMBLE2]",
    "",
    "À quoi ça sert : transformer des caractères un par un. tr lit seulement ce qu'on lui envoie",
    "par un pipe (ou < fichier), jamais un nom de fichier.",
    "",
    "Exemples :",
    "  echo bonjour | tr 'a-z' 'A-Z'               met en majuscules",
    "  tr '[:lower:]' '[:upper:]' < notes.txt      pareil, avec les classes",
    "  tr -d '\\r' < windows.txt > unix.txt         supprime les retours chariot",
    "  tr -s ' ' < colonnes.txt                    fusionne les espaces successifs",
    "  echo 'Uryyb' | tr 'A-Za-z' 'N-ZA-Mn-za-m'    ROT13 (décale chaque lettre de 13)",
    "",
    "Options : -d supprime, -s fusionne les répétitions, -c prend le complément de ENSEMBLE1.",
    "Classes : [:lower:] [:upper:] [:digit:] [:alpha:] [:alnum:] [:space:] [:punct:]…",
    "Échappements : \\n (fin de ligne), \\t (tabulation), \\\\ ; plages : a-z, 0-9.",
  ]),
  run(ctx) {
    const o = parseOptions("tr", ctx.argv.slice(1), {
      flags: "cCdst",
      long: { "--complement": "c", "--delete": "d", "--squeeze-repeats": "s", "--truncate-set1": "t" },
    });
    if ("exitCode" in o) return o;
    const complement = o.flags.has("c") || o.flags.has("C");
    const del = o.flags.has("d");
    const squeeze = o.flags.has("s");
    const ops = o.operands;
    if (ops.length === 0) return usageError("tr", "missing operand");
    const translating = !del && ops.length > 1;
    if (del && !squeeze && ops.length > 1) {
      return usageError("tr", `extra operand ${q(ops[1])}\nOnly one string may be given when deleting without squeezing repeated characters.`);
    }
    if (ops.length > 2) return extraOperand("tr", ops[2]);
    if (!del && !squeeze && ops.length === 1) return usageError("tr", `missing operand after ${q(ops[0])}\nTwo strings must be given when translating.`);
    if (del && squeeze && ops.length === 1) return usageError("tr", `missing operand after ${q(ops[0])}\nTwo strings must be given when both deleting and squeezing repeats.`);
    let set1: ReturnType<typeof parseSet>;
    let set2: ReturnType<typeof parseSet> | null = null;
    try {
      set1 = parseSet(ops[0], false);
      if (ops.length > 1) set2 = parseSet(ops[1], true);
    } catch (e) {
      if (!(e instanceof TrError)) throw e;
      return { stdout: "", stderr: `tr: ${e.message}`, exitCode: 1 };
    }
    const in1 = new Uint8Array(256);
    for (const b of set1.bytes) in1[b] = 1;
    // -c : le complément, dans l'ordre des octets.
    const s1 = complement ? Array.from({ length: 256 }, (_, b) => b).filter((b) => !in1[b]) : set1.bytes;
    const member1 = new Uint8Array(256);
    for (const b of s1) member1[b] = 1;
    const map = new Int16Array(256).fill(-1);
    if (translating && set2) {
      if (set2.classes.some((c) => c !== "upper" && c !== "lower")) {
        return { stdout: "", stderr: "tr: when translating, the only character classes that may appear in\nstring2 are 'upper' and 'lower'", exitCode: 1 };
      }
      let s2 = set2.bytes;
      if (set2.fill) {
        const missing = Math.max(0, s1.length - s2.length);
        s2 = [...s2.slice(0, set2.fill.at), ...Array(missing).fill(set2.fill.byte), ...s2.slice(set2.fill.at)];
      }
      if (s2.length === 0 && s1.length > 0) return { stdout: "", stderr: "tr: when not truncating set1, string2 must be non-empty", exitCode: 1 };
      const n = o.flags.has("t") ? Math.min(s1.length, s2.length) : s1.length;
      for (let i = 0; i < n; i++) map[s1[i]] = s2[Math.min(i, s2.length - 1)];
    }
    const squeezeSet = new Uint8Array(256);
    if (squeeze) for (const b of set2 ? set2.bytes : s1) squeezeSet[b] = 1;
    if (!chargeText(ctx, ctx.stdin.length)) return textResult("", [textWorkNotice("tr")]);
    const input = toBytes(ctx.stdin);
    const out = new Uint8Array(input.length);
    let len = 0;
    let last = -1;
    for (let i = 0; i < input.length; i++) {
      if (i % (64 * BUDGET_EVERY) === 0) checkBudget(ctx);
      let b = input[i];
      if (del && member1[b]) continue;
      if (translating && map[b] !== -1) b = map[b];
      if (squeeze && squeezeSet[b] && b === last) continue;
      out[len++] = b;
      last = b;
    }
    return { stdout: fromBytes(out.subarray(0, len)), exitCode: 0 };
  },
};

// ———————————————————————————————————————— tee

const tee: Command = {
  name: "tee",
  summary: "Recopie son entrée à l'écran ET dans des fichiers.",
  manual: lines([
    "tee [-a] fichier...",
    "",
    "À quoi ça sert : garder une copie de ce qui passe dans un pipe, tout en le laissant continuer.",
    "",
    "Options :",
    "  -a  ajoute à la fin des fichiers au lieu de les remplacer",
    "",
    "Exemples :",
    "  nmap 10.10.0.0/24 | tee scan.txt          affiche le scan et l'enregistre",
    "  grep ERROR app.log | tee -a erreurs.txt | wc -l",
    "",
    "Il faut le droit d'écriture sur le fichier (ou sur le dossier pour le créer).",
  ]),
  run(ctx) {
    const o = parseOptions("tee", ctx.argv.slice(1), { flags: "ai", long: { "--append": "a", "--ignore-interrupts": "i" } });
    if ("exitCode" in o) return o;
    if (o.operands.length > MAX_FILE_ARGS) return tooManyArgs("tee");
    const { vfs, cred, abs } = tools(ctx);
    const content = ctx.stdin;
    if (!chargeText(ctx, content.length * Math.max(1, o.operands.length))) return textResult("", [textWorkNotice("tee")]);
    const append = o.flags.has("a");
    const errors: string[] = [];
    for (const f of o.operands) {
      checkBudget(ctx);
      const a = abs(f);
      const before = vfs.stat(a, cred);
      // Comme open(2) : un nom fini par / ne peut pas être ouvert comme fichier.
      if (f === "" || (f.endsWith("/") && a !== "/")) {
        errors.push(`tee: ${f}: ${f === "" ? "No such file or directory" : before && before.kind !== "dir" ? "Not a directory" : "Is a directory"}`);
        continue;
      }
      try {
        vfs.write(a, content, { append, cred, mode: 0o666 & ~ctx.session.umask });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        errors.push(`tee: ${f}: ${vfsMessage(e.code)}`);
        continue;
      }
      // Contrat des événements (eventLog.ts) : créé, tronqué, ou complété par un ajout non vide.
      if (vfs.stat(a, cred)?.device !== undefined) continue;
      if (before === null) ctx.events.emit({ type: "file_created", host: ctx.host.ip, path: a });
      else if (!append || content !== "") ctx.events.emit({ type: "file_modified", host: ctx.host.ip, path: a });
    }
    return textResult(content, errors);
  },
};

// ———————————————————————————————————————— rev, nl

const rev: Command = {
  name: "rev",
  summary: "Écrit chaque ligne à l'envers.",
  manual: lines([
    "rev [fichier...]",
    "",
    "À quoi ça sert : inverser les caractères de chaque ligne.",
    "Exemples :",
    "  echo bonjour | rev                    ruojnob",
    "  rev indice.txt                        lit un message écrit à l'envers",
    "  echo a.b.example.com | rev | cut -d. -f1-2 | rev   les deux derniers morceaux d'un nom",
  ]),
  run(ctx) {
    for (const a of ctx.argv.slice(1)) if (a.startsWith("-") && a !== "-") return unsupportedOption("rev", a);
    const read = readInputs("rev", ctx, ctx.argv.slice(1), { error: (name, e) => `rev: cannot open ${name}: ${vfsMessage(e.code)}` });
    if ("exitCode" in read) return read;
    let out = "";
    let n = 0;
    for (const inp of read.inputs) {
      const parts = inp.content.split("\n");
      parts.forEach((line, i) => {
        tick(ctx, n++);
        out += [...line].reverse().join("");
        if (i < parts.length - 1) out += "\n";
      });
    }
    return textResult(out, read.errors);
  },
};

const nl: Command = {
  name: "nl",
  summary: "Numérote les lignes d'un fichier.",
  manual: lines([
    "nl [-b a|t|n] [-n ln|rn|rz] [-w N] [-s SÉP] [-v DÉBUT] [-i PAS] [fichier...]",
    "",
    "À quoi ça sert : numéroter les lignes (par défaut, seulement les lignes non vides).",
    "",
    "Options :",
    "  -b a      numérote toutes les lignes (t : non vides, par défaut ; n : aucune)",
    "  -n rz     numéros complétés par des zéros (ln : à gauche, rn : à droite)",
    "  -w N      largeur du numéro (6 par défaut) ; -s SÉP : séparateur (tabulation par défaut)",
    "  -v N      premier numéro ; -i N : pas entre deux numéros",
    "",
    "Exemple : nl -b a script.sh   (cat -n fait presque pareil)",
  ]),
  run(ctx) {
    const o = parseOptions("nl", ctx.argv.slice(1), {
      flags: "",
      valued: "bnwsvi",
      long: { "--body-numbering=": "b", "--number-format=": "n", "--number-width=": "w", "--number-separator=": "s", "--starting-line-number=": "v", "--line-increment=": "i" },
    });
    if ("exitCode" in o) return o;
    const style = o.values.get("b") ?? "t";
    if (!["a", "t", "n"].includes(style)) {
      if (style.startsWith("p")) return { stdout: "", stderr: "nl: (CyberLab) le style -b pMOTIF n'est pas simulé : numérote avec -b a ou filtre avec grep -n.", exitCode: 1 };
      return { stdout: "", stderr: `nl: invalid body numbering style: ${q(style)}`, exitCode: 1 };
    }
    const format = o.values.get("n") ?? "rn";
    if (!["ln", "rn", "rz"].includes(format)) return { stdout: "", stderr: `nl: invalid line number format: ${q(format)}`, exitCode: 1 };
    const int = (k: string, def: number, what: string, min: number): number | CommandResult => {
      const v = o.values.get(k);
      if (v === undefined) return def;
      if (!/^-?\d+$/.test(v) || Number(v) < min) return { stdout: "", stderr: `nl: invalid ${what}: ${q(v)}`, exitCode: 1 };
      return Number(v);
    };
    const width = int("w", 6, "line number field width", 1);
    if (typeof width !== "number") return width;
    const start = int("v", 1, "starting line number", -Infinity);
    if (typeof start !== "number") return start;
    const incr = int("i", 1, "line number increment", -Infinity);
    if (typeof incr !== "number") return incr;
    if (width > 4096) return { stdout: "", stderr: `nl: invalid line number field width: ${q(String(width))}`, exitCode: 1 };
    const sep = o.values.get("s") ?? "\t";
    const blank = " ".repeat(width + sep.length);
    const read = readInputs("nl", ctx, o.operands);
    if ("exitCode" in read) return read;
    let out = "";
    let num = start;
    let n = 0;
    for (const inp of read.inputs) {
      const parts = inp.content.split("\n");
      for (let i = 0; i < parts.length; i++) {
        const line = parts[i];
        const eol = i < parts.length - 1;
        if (!eol && line === "") break;
        tick(ctx, n++);
        const numbered = style === "a" || (style === "t" && line !== "");
        if (numbered) {
          const s = String(num);
          out += format === "ln" ? s.padEnd(width, " ") : format === "rz" ? (num < 0 ? `-${s.slice(1).padStart(width - 1, "0")}` : s.padStart(width, "0")) : s.padStart(width, " ");
          out += sep;
          num += incr;
        } else out += blank;
        out += line + (eol ? "\n" : "");
      }
      if (outputFull(out)) break;
    }
    return textResult(out, read.errors);
  },
};

// ———————————————————————————————————————— column

const column: Command = {
  name: "column",
  summary: "Aligne un texte en tableau (column -t).",
  manual: lines([
    "column -t [-s SÉPARATEURS] [-o SÉP] [fichier...]",
    "",
    "À quoi ça sert : aligner des colonnes pour les rendre lisibles.",
    "",
    "Options :",
    "  -t      tableau : chaque ligne est découpée en colonnes, alignées",
    "  -s SÉP  caractères qui séparent les colonnes à l'entrée (les blancs par défaut)",
    "  -o SÉP  séparateur des colonnes à la sortie (deux espaces par défaut)",
    "",
    "Exemple : cut -d: -f1,3,7 /etc/passwd | column -t -s:",
    "Non simulé : column sans -t (remplissage selon la largeur de l'écran).",
  ]),
  run(ctx) {
    const o = parseOptions("column", ctx.argv.slice(1), {
      flags: "t",
      valued: "so",
      long: { "--table": "t", "--separator=": "s", "--output-separator=": "o" },
    });
    if ("exitCode" in o) return o;
    if (!o.flags.has("t")) {
      return { stdout: "", stderr: "column: (CyberLab) seul « column -t » (tableau) est simulé : le remplissage selon la largeur de l'écran ne l'est pas.", exitCode: 1 };
    }
    const seps = o.values.get("s") ?? " \t";
    const outSep = o.values.get("o") ?? "  ";
    const read = readInputs("column", ctx, o.operands);
    if ("exitCode" in read) return read;
    const rows: string[][] = [];
    const isSep = (c: string) => seps.includes(c);
    let n = 0;
    for (const inp of read.inputs) {
      for (const line of splitLines(inp.content)) {
        tick(ctx, n++);
        // Séparateurs successifs fusionnés ; lignes vides ignorées (util-linux).
        const cells: string[] = [];
        let cur = "";
        for (const c of line) {
          if (isSep(c)) {
            if (cur !== "") cells.push(cur);
            cur = "";
          } else cur += c;
        }
        if (cur !== "") cells.push(cur);
        if (cells.length > 0) rows.push(cells);
      }
    }
    const widths: number[] = [];
    for (const r of rows) r.forEach((c, i) => (widths[i] = Math.max(widths[i] ?? 0, [...c].length)));
    const out = rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c + " ".repeat(widths[i] - [...c].length))).join(outSep));
    return textResult(joinLines(out), read.errors);
  },
};

// ———————————————————————————————————————— seq

const SEQ_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

const seq: Command = {
  name: "seq",
  summary: "Affiche une suite de nombres.",
  manual: lines([
    "seq [-s SÉP] [-w] [PREMIER [PAS]] DERNIER",
    "",
    "À quoi ça sert : produire une suite de nombres, une par ligne.",
    "",
    "Exemples :",
    "  seq 5                    1 2 3 4 5 (un par ligne)",
    "  seq 0 5 20               0 5 10 15 20",
    "  seq -w 1 10              01 02 … 10 (même largeur)",
    "  seq -s, 3                1,2,3",
    "  for i in $(seq 1 3); do echo serveur$i; done",
    "Non simulé : -f (format printf).",
  ]),
  run(ctx) {
    let sep = "\n";
    let equal = false;
    const nums: string[] = [];
    const args = ctx.argv.slice(1);
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      // Un nombre négatif est un opérande, pas une option.
      if (SEQ_NUMBER.test(a) || !a.startsWith("-") || a === "-") nums.push(a);
      else if (a === "-w" || a === "--equal-width") equal = true;
      else if (a === "-s" || a.startsWith("--separator=")) {
        const v = a === "-s" ? args[++i] : a.slice(12);
        if (v === undefined) return usageError("seq", "option requires an argument -- 's'");
        sep = v;
      } else if (a.startsWith("-s")) sep = a.slice(2);
      else if (a === "--") nums.push(...args.slice(i + 1));
      else return unsupportedOption("seq", a);
      if (a === "--") break;
    }
    if (nums.length === 0) return usageError("seq", "missing operand");
    if (nums.length > 3) return extraOperand("seq", nums[3]);
    for (const n of nums) if (!SEQ_NUMBER.test(n)) return usageError("seq", `invalid floating point argument: ${q(n)}`);
    const [firstS, stepS, lastS] = nums.length === 1 ? ["1", "1", nums[0]] : nums.length === 2 ? [nums[0], "1", nums[1]] : nums;
    const decimals = (s: string) => (s.includes(".") ? s.length - s.indexOf(".") - 1 : 0);
    // Précision de sortie : celle de PREMIER et du PAS ; calcul exact en entiers mis à l'échelle.
    const prec = Math.max(decimals(firstS), decimals(stepS));
    const scale = Math.max(prec, decimals(lastS));
    const toInt = (s: string) => {
      const neg = s.startsWith("-");
      const body = s.replace(/^[+-]/, "");
      const [i, f = ""] = body.split(".");
      const v = BigInt((i || "0") + f.padEnd(scale, "0").slice(0, scale));
      return neg ? -v : v;
    };
    const first = toInt(firstS);
    const step = toInt(stepS);
    const last = toInt(lastS);
    if (step === BigInt(0)) return usageError("seq", `invalid Zero increment value: ${q(stepS)}`);
    const unit = BigInt(10) ** BigInt(scale - prec);
    const fmt = (v: bigint) => {
      const neg = v < BigInt(0);
      const digits = ((neg ? -v : v) / unit).toString().padStart(prec + 1, "0");
      const text = prec === 0 ? digits : `${digits.slice(0, -prec)}.${digits.slice(-prec)}`;
      return (neg ? "-" : "") + text;
    };
    const width = equal ? Math.max(fmt(first).length, fmt(last).length) : 0;
    const pad = (s: string) => (s.length >= width ? s : s.startsWith("-") ? `-${s.slice(1).padStart(width - 1, "0")}` : s.padStart(width, "0"));
    const parts: string[] = [];
    let size = 0;
    let i = 0;
    for (let v = first; step > BigInt(0) ? v <= last : v >= last; v += step) {
      if (++i % BUDGET_EVERY === 0) {
        checkBudget(ctx);
        if (!chargeText(ctx, BUDGET_EVERY * 8)) return textResult(parts.join(sep), [textWorkNotice("seq")]);
      }
      const s = pad(fmt(v));
      parts.push(s);
      size += s.length + sep.length;
      // Au-delà, le shell tronque la sortie : inutile de produire la suite.
      if (size > MAX_OUTPUT) break;
    }
    return { stdout: parts.length === 0 ? "" : parts.join(sep) + "\n", exitCode: 0 };
  },
};

// ———————————————————————————————————————— paste, comm

const paste: Command = {
  name: "paste",
  summary: "Colle les lignes de plusieurs fichiers côte à côte.",
  manual: lines([
    "paste [-d SÉPARATEURS] [-s] [fichier...]",
    "",
    "À quoi ça sert : réunir les lignes de même rang de plusieurs fichiers, séparées par une tabulation.",
    "",
    "Options :",
    "  -d LISTE  séparateurs à utiliser (à tour de rôle) au lieu de la tabulation",
    "  -s        met toutes les lignes d'un fichier sur une seule ligne",
    "",
    "Exemples :",
    "  paste noms.txt mots_de_passe.txt       noms et mots de passe côte à côte",
    "  paste -sd, liste.txt                   a,b,c sur une ligne",
    "  cat liste.txt | paste - -              deux lignes par ligne",
  ]),
  run(ctx) {
    const o = parseOptions("paste", ctx.argv.slice(1), { flags: "s", valued: "d", long: { "--serial": "s", "--delimiters=": "d" } });
    if ("exitCode" in o) return o;
    const list = o.values.get("d");
    // Séparateurs à tour de rôle ; `\0` : aucun séparateur (une liste vide aussi).
    const ds: string[] = [];
    if (list === undefined) ds.push("\t");
    else {
      for (let i = 0; i < list.length; i++) {
        if (list[i] === "\\" && i + 1 < list.length) {
          const d = list[++i];
          ds.push(d === "0" ? "" : unescapeC(`\\${d}`));
        } else ds.push(list[i]);
      }
      if (ds.length === 0) ds.push("");
    }
    const read = readInputs("paste", ctx, o.operands, { fatal: true });
    if ("exitCode" in read) return read;
    if (read.failed) return textResult("", read.errors, 1);
    // Plusieurs `-` lisent la même entrée standard, ligne par ligne, à tour de rôle.
    const stdinLines = splitLines(ctx.stdin);
    let stdinPos = 0;
    const sources = read.inputs.map((inp) => (inp.stdin ? null : splitLines(inp.content)));
    const out: string[] = [];
    if (o.flags.has("s")) {
      sources.forEach((ls) => {
        const ln = ls ?? stdinLines.slice(stdinPos);
        if (ls === null) stdinPos = stdinLines.length;
        let s = "";
        ln.forEach((l, i) => {
          tick(ctx, i);
          s += (i > 0 ? ds[(i - 1) % ds.length] : "") + l;
        });
        out.push(s);
      });
      return textResult(joinLines(out), read.errors);
    }
    const pos = sources.map(() => 0);
    for (let row = 0; ; row++) {
      tick(ctx, row);
      let any = false;
      let s = "";
      sources.forEach((ls, f) => {
        let line = "";
        if (ls === null) {
          if (stdinPos < stdinLines.length) {
            line = stdinLines[stdinPos++];
            any = true;
          }
        } else if (pos[f] < ls.length) {
          line = ls[pos[f]++];
          any = true;
        }
        s += (f > 0 ? ds[(f - 1) % ds.length] : "") + line;
      });
      if (!any) break;
      out.push(s);
    }
    return textResult(joinLines(out), read.errors);
  },
};

const comm: Command = {
  name: "comm",
  summary: "Compare deux fichiers triés ligne à ligne.",
  manual: lines([
    "comm [-1] [-2] [-3] fichier1 fichier2",
    "",
    "À quoi ça sert : comparer deux listes TRIÉES (sort d'abord). Trois colonnes :",
    "les lignes seulement dans fichier1, seulement dans fichier2, et dans les deux.",
    "",
    "Options : -1, -2, -3 cachent la colonne correspondante.",
    "Exemples :",
    "  comm -12 avant.txt apres.txt     lignes communes aux deux",
    "  comm -13 avant.txt apres.txt     lignes nouvelles dans apres.txt",
  ]),
  run(ctx) {
    const o = parseOptions("comm", ctx.argv.slice(1), { flags: "123", long: {} });
    if ("exitCode" in o) return o;
    if (o.operands.length === 0) return missingOperand("comm");
    if (o.operands.length === 1) return usageError("comm", `missing operand after ${q(o.operands[0])}`);
    if (o.operands.length > 2) return extraOperand("comm", o.operands[2]);
    const read = readInputs("comm", ctx, o.operands, { fatal: true });
    if ("exitCode" in read) return read;
    if (read.failed) return textResult("", read.errors, 1);
    const [a, b] = read.inputs.map((i) => splitLines(i.content));
    const show = [!o.flags.has("1"), !o.flags.has("2"), !o.flags.has("3")];
    const prefix = ["", show[0] ? "\t" : "", (show[0] ? "\t" : "") + (show[1] ? "\t" : "")];
    const out: string[] = [];
    const errors: string[] = [];
    const unsorted = [false, false];
    const checkOrder = (ls: string[], i: number, f: 0 | 1) => {
      if (!unsorted[f] && i > 0 && cmpBytes(ls[i - 1], ls[i]) > 0) {
        unsorted[f] = true;
        errors.push(`comm: file ${f + 1} is not in sorted order`);
      }
    };
    let i = 0;
    let j = 0;
    let n = 0;
    while (i < a.length || j < b.length) {
      tick(ctx, n++);
      const c = i >= a.length ? 1 : j >= b.length ? -1 : cmpBytes(a[i], b[j]);
      if (c < 0) {
        checkOrder(a, i, 0);
        if (show[0]) out.push(prefix[0] + a[i]);
        i++;
      } else if (c > 0) {
        checkOrder(b, j, 1);
        if (show[1]) out.push(prefix[1] + b[j]);
        j++;
      } else {
        checkOrder(a, i, 0);
        checkOrder(b, j, 1);
        if (show[2]) out.push(prefix[2] + a[i]);
        i++;
        j++;
      }
    }
    if (errors.length > 0) errors.push("comm: input is not in sorted order");
    return textResult(joinLines(out), errors);
  },
};

// ———————————————————————————————————————— strings, xxd

const strings: Command = {
  name: "strings",
  summary: "Affiche les suites de caractères lisibles d'un fichier (binaire).",
  manual: lines([
    "strings [-n N] [fichier...]",
    "",
    "À quoi ça sert : trouver le texte lisible caché dans un fichier binaire (programme, image…) :",
    "mots de passe en dur, adresses, messages.",
    "",
    "Options :",
    "  -n N  longueur minimale d'une suite (4 par défaut)    Exemple : strings -n 8 programme",
    "",
    "Exemple : strings sauvegarde.bin | grep -i pass",
    "Non simulés : -t (position), -e (encodage).",
  ]),
  run(ctx) {
    const args = ctx.argv.slice(1).map((a) => (/^-\d+$/.test(a) ? `-n${a.slice(1)}` : a));
    const o = parseOptions("strings", args, { flags: "a", valued: "n", long: { "--all": "a", "--bytes=": "n" } });
    if ("exitCode" in o) return o;
    const nv = o.values.get("n") ?? "4";
    if (!/^\d+$/.test(nv) || Number(nv) < 1) return { stdout: "", stderr: `strings: invalid minimum string length ${nv}`, exitCode: 1 };
    const min = Number(nv);
    const read = readInputs("strings", ctx, o.operands, {
      error: (name, e) => (e.code === "ENOENT" ? `strings: '${name}': No such file` : e.code === "EISDIR" ? `strings: Warning: '${name}' is a directory` : `strings: ${name}: ${vfsMessage(e.code)}`),
    });
    if ("exitCode" in read) return read;
    let out = "";
    for (const inp of read.inputs) {
      const bytes = toBytes(inp.content);
      let start = -1;
      for (let i = 0; i <= bytes.length; i++) {
        if (i % (64 * BUDGET_EVERY) === 0) checkBudget(ctx);
        const b = bytes[i];
        const printable = i < bytes.length && ((b >= 32 && b <= 126) || b === 9);
        if (printable && start === -1) start = i;
        if (!printable && start !== -1) {
          if (i - start >= min) out += fromBytes(bytes.subarray(start, i)) + "\n";
          start = -1;
        }
      }
      if (outputFull(out)) break;
    }
    return textResult(out, read.errors);
  },
};

/** Nombre de xxd : décimal, ou hexadécimal en `0x…`. */
function xxdNumber(s: string): number | null {
  if (/^0x[0-9a-f]+$/i.test(s)) return parseInt(s, 16);
  if (/^\+?\d+$/.test(s)) return Number(s.replace("+", ""));
  return null;
}

const xxd: Command = {
  name: "xxd",
  summary: "Affiche un fichier en hexadécimal (octet par octet).",
  manual: lines([
    "xxd [-l N] [-s N] [-c N] [-g N] [-p] [-u] [fichier]",
    "",
    "À quoi ça sert : voir les octets exacts d'un fichier : à gauche la position, au milieu les octets",
    "en hexadécimal, à droite les caractères lisibles (un point pour les autres).",
    "",
    "Options :",
    "  -l N  seulement les N premiers octets        Exemple : xxd -l 16 image.png",
    "  -s N  commence à l'octet N",
    "  -c N  N octets par ligne (16 par défaut) ; -g N : octets par groupe (2 par défaut)",
    "  -p    hexadécimal brut, sans position ni texte",
    "  -u    lettres hexadécimales en majuscules",
    "",
    "Exemple : echo -n 'CyberLab' | xxd",
    "Non simulé : -r (reconstruire un fichier depuis un dump hexadécimal).",
  ]),
  run(ctx) {
    const args = ctx.argv.slice(1);
    if (args.includes("-r") || args.includes("-revert")) {
      return { stdout: "", stderr: "xxd: (CyberLab) -r (reconstruire un fichier depuis un dump hexadécimal) n'est pas simulé.", exitCode: 1 };
    }
    const o = parseOptions("xxd", args, { flags: "pu", valued: "lscg", long: { "--ps": "p", "--plain": "p" } });
    if ("exitCode" in o) return o;
    const num = (k: string): number | undefined | CommandResult => {
      const v = o.values.get(k);
      if (v === undefined) return undefined;
      const n = xxdNumber(v);
      if (n === null) return { stdout: "", stderr: `xxd: invalid number '${v}'`, exitCode: 1 };
      return n;
    };
    const len = num("l");
    const seek = num("s");
    const colsV = num("c");
    const groupV = num("g");
    for (const v of [len, seek, colsV, groupV]) if (typeof v === "object") return v;
    if (o.operands.length > 1) return { stdout: "", stderr: "xxd: (CyberLab) le fichier de sortie en second argument n'est pas simulé : utilise « xxd entrée > sortie ».", exitCode: 1 };
    const plain = o.flags.has("p");
    const cols = (colsV as number | undefined) ?? (plain ? 30 : 16);
    if (cols < 1 || (!plain && cols > 256)) return { stdout: "", stderr: "xxd: invalid number of columns (max. 256).", exitCode: 1 };
    let group = (groupV as number | undefined) ?? 2;
    if (group < 1 || group > cols) group = cols;
    const read = readInputs("xxd", ctx, o.operands, { fatal: true });
    if ("exitCode" in read) return read;
    if (read.failed) return textResult("", read.errors, 2);
    const all = toBytes(read.inputs[0].content);
    const from = Math.min((seek as number | undefined) ?? 0, all.length);
    const bytes = all.subarray(from, len === undefined ? all.length : Math.min(all.length, from + (len as number)));
    const hexOf = (b: number) => {
      const h = b.toString(16).padStart(2, "0");
      return o.flags.has("u") ? h.toUpperCase() : h;
    };
    let out = "";
    if (plain) {
      for (let i = 0; i < bytes.length; i += cols) {
        if (i % (cols * BUDGET_EVERY) === 0) checkBudget(ctx);
        out += Array.from(bytes.subarray(i, i + cols), hexOf).join("") + "\n";
        if (outputFull(out)) break;
      }
      return { stdout: out, exitCode: 0 };
    }
    // Colonnes de xxd : position, octets (un espace après chaque groupe), puis le texte.
    const grpLen = 2 * group + 1;
    const hexStart = 10;
    const asciiStart = 9 + 3 + Math.floor((grpLen * cols - 1) / group);
    for (let off = 0; off < bytes.length; off += cols) {
      if (off % (cols * BUDGET_EVERY) === 0) checkBudget(ctx);
      const chunk = bytes.subarray(off, off + cols);
      const line = Array<string>(asciiStart + chunk.length).fill(" ");
      const addr = (from + off).toString(16).padStart(8, "0") + ":";
      for (let k = 0; k < addr.length; k++) line[k] = addr[k];
      chunk.forEach((b, x) => {
        const c = hexStart + Math.floor((grpLen * x) / group);
        const h = hexOf(b);
        line[c] = h[0];
        line[c + 1] = h[1];
        line[asciiStart + x] = b > 31 && b < 127 ? String.fromCharCode(b) : ".";
      });
      out += line.join("") + "\n";
      if (outputFull(out)) break;
    }
    return { stdout: out, exitCode: 0 };
  },
};

// ———————————————————————————————————————— split (non simulé)

const split: Command = {
  name: "split",
  summary: "Découpe un fichier en morceaux (non simulé dans CyberLab).",
  manual: lines([
    "split [options] fichier [préfixe]",
    "",
    "À quoi ça sert (sur un vrai Linux) : découper un gros fichier en morceaux (xaa, xab…).",
    "Dans CyberLab, split n'est pas simulé : pour prendre une partie d'un fichier, utilise",
    "head -n N, tail -n +N ou sed -n 'A,Bp'.",
  ]),
  run() {
    return { stdout: "", stderr: "split: (CyberLab) split n'est pas simulé : utilise head -n N ou tail -n +N pour prendre une partie d'un fichier.", exitCode: 1 };
  },
};

export const textUtilCommands: Command[] = [wc, sort, uniq, cut, tr, tee, rev, nl, column, seq, paste, comm, strings, xxd, split];
