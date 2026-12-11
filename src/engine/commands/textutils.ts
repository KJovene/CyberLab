import { VfsError, vfsMessage } from "../world/vfs";
import { tools } from "./fileutil";
import { missingOperand, parseOptions, q, unsupportedOption } from "./fs";
import { checkBudget, MAX_FILE_ARGS, spendWork, tooManyArgs } from "./limits";
import {
  chargeText,
  extraOperand,
  fromBytes,
  joinLines,
  readFile,
  readInputs,
  splitLines,
  TextOutput,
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

function wcCount(s: string, ctx: CommandContext): WcCounts {
  let l = 0;
  let w = 0;
  let m = 0;
  let inWord = false;
  for (let i = 0; i < s.length; i++) {
    if (i % (64 * BUDGET_EVERY) === 0) checkBudget(ctx);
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
  manual: {
    synopsis: ["wc [-lwcm] [fichier...]"],
    description: [
      "wc compte. Sans option : lignes, mots et octets. Avec plusieurs fichiers, une dernière ligne « total » fait la somme. Sans fichier, wc compte ce qu'il reçoit par un tube.",
    ],
    options: [
      ["-l", "nombre de lignes (aussi --lines)."],
      ["-w", "nombre de mots (aussi --words)."],
      ["-c", "nombre d'octets (aussi --bytes)."],
      ["-m", "nombre de caractères : un accent compte 2 octets mais 1 caractère (aussi --chars)."],
    ],
    examples: [
      ["wc -l /etc/passwd", "combien de comptes sur la machine."],
      ["grep Failed /var/log/auth.log | wc -l", "combien de tentatives ratées."],
      ["wc -l /var/log/*.log", "les lignes de chaque journal, et le total."],
    ],
    notSimulated: "-L, --files0-from.",
    seeAlso: ["grep", "sort", "uniq"],
  },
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
    // Entrée standard redirigée depuis un fichier ordinaire (`wc < f`) : coreutils voit sa taille (fstat).
    const stdinStat = ctx.stdinFile ? { kind: "file" as const, size: ctx.stdinFile.size, device: undefined } : "pipe";
    const stats = names.map((n) => (n === "-" ? stdinStat : vfs.stat(abs(n), cred)));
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
      const n = wcCount(content, ctx);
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

/** Clés `-k` au plus (chacune est extraite et gardée pour chaque ligne). */
export const MAX_SORT_KEYS = 32;
/** Couples ligne × clé supplémentaire pour une unité du travail de la ligne. */
const LINE_KEYS_PER_WORK = 4;

/**
 * Tri fusion stable (de bas en haut) des indices `0..n-1`, interruptible : le budget de rejeu est
 * contrôlé toutes les 4 096 comparaisons (le tri natif de JavaScript ne peut pas l'être).
 */
function mergeSort(n: number, cmp: (x: number, y: number) => number, ctx: CommandContext): Int32Array {
  let a = new Int32Array(n);
  for (let i = 0; i < n; i++) a[i] = i;
  let b = new Int32Array(n);
  let count = 0;
  for (let width = 1; width < n; width *= 2) {
    for (let lo = 0; lo < n; lo += 2 * width) {
      const mid = Math.min(lo + width, n);
      const hi = Math.min(lo + 2 * width, n);
      let i = lo;
      let j = mid;
      let k = lo;
      while (i < mid && j < hi) {
        if (++count % 4096 === 0) checkBudget(ctx);
        b[k++] = cmp(a[j], a[i]) < 0 ? a[j++] : a[i++];
      }
      while (i < mid) b[k++] = a[i++];
      while (j < hi) b[k++] = a[j++];
    }
    [a, b] = [b, a];
  }
  return a;
}

const sort: Command = {
  name: "sort",
  summary: "Trie les lignes d'un texte.",
  manual: {
    synopsis: ["sort [-nrufhbs] [-k clé] [-t sep] [fichier...]"],
    description: [
      "sort trie des lignes, dans l'ordre des caractères par défaut. Avec uniq, il sert à compter : sort | uniq -c | sort -rn donne les lignes les plus fréquentes en premier.",
    ],
    options: [
      ["-n", "tri numérique : 10 après 9 (aussi --numeric-sort)."],
      ["-r", "ordre inverse (aussi --reverse)."],
      ["-u", "une seule fois chaque ligne (ou clé) identique (aussi --unique)."],
      ["-k n", "trie sur le champ n (-k 2,2 : seulement le champ 2 ; -k 3n : numérique)."],
      ["-t c", "séparateur de champs (les blancs par défaut)."],
      ["-h", "tailles lisibles : 2K < 1M < 3G, comme du -h."],
      ["-f", "ignore la casse ; -b : ignore les blancs en tête ; -s : tri stable."],
    ],
    notSimulated: "-V (versions), -o (utilise plutôt > fichier), -M, -R, -c.",
    examples: [
      ["sort /etc/passwd", "les comptes par ordre alphabétique."],
      ["sort -t: -k3 -n /etc/passwd", "les comptes triés par uid."],
      ["du -h /var/log | sort -h", "les dossiers du plus petit au plus gros."],
      ["cut -d' ' -f1 acces.log | sort | uniq -c | sort -rn", "les adresses qui reviennent le plus souvent."],
    ],
    seeAlso: ["uniq", "cut", "wc"],
  },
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
    // Chaque spécification est d'abord validée (message de coreutils), puis leur nombre est borné.
    const keys: SortKey[] = [];
    for (const spec of keySpecs) {
      const k = parseKey(spec, g);
      if (!k) return { stdout: "", stderr: `sort: invalid field specification ${q(spec)}`, exitCode: 2 };
      keys.push(k);
    }
    if (keys.length > MAX_SORT_KEYS) return { stdout: "", stderr: `sort: (CyberLab) nombre de clés -k limité à ${MAX_SORT_KEYS}`, exitCode: 2 };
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
    // Chaque clé au-delà de la première est extraite et gardée pour chaque ligne : elle coûte au travail.
    if (!spendWork(ctx, Math.floor((all.length * (keys.length - 1)) / LINE_KEYS_PER_WORK))) return textResult("", [...read.errors, textWorkNotice("sort")], 2);
    // Clés précalculées une fois par ligne (tableau plat : ligne × clé).
    const K = keys.length;
    const plain = whole && !g.blanks && !g.numeric && !g.human && !g.fold;
    const values: KeyValue[] = plain ? all : new Array(all.length * K);
    if (!plain) {
      for (let i = 0; i < all.length; i++) {
        tick(ctx, i);
        const line = all[i];
        for (let k = 0; k < K; k++) {
          const key = keys[k];
          let v: KeyValue;
          if (whole) v = keyValue(key.blanks ? line.replace(/^[ \t]+/, "") : line, key);
          else {
            const st = keyStart(line, key, tab);
            const e = keyEnd(line, key, tab);
            v = keyValue(e > st ? line.slice(st, e) : "", key);
          }
          values[i * K + k] = v;
        }
      }
    }
    const cmpKeys = (x: number, y: number) => {
      for (let k = 0; k < K; k++) {
        const c = cmpKey(values[x * K + k], values[y * K + k]);
        if (c !== 0) return keys[k].reverse ? -c : c;
      }
      return 0;
    };
    const order = mergeSort(all.length, (x, y) => {
      const c = cmpKeys(x, y);
      if (c !== 0 || stable || unique) return c;
      // Dernier recours : la ligne entière, octet par octet (inversée avec -r).
      const d = cmpBytes(all[x], all[y]);
      return g.reverse ? -d : d;
    }, ctx);
    const out = new TextOutput(ctx, "sort");
    let prev = -1;
    for (let n = 0; n < order.length; n++) {
      const i = order[n];
      if (unique && prev !== -1 && cmpKeys(prev, i) === 0) continue;
      if (!out.add(all[i]) || !out.add("\n")) break;
      prev = i;
    }
    return out.result(read.errors);
  },
};

// ———————————————————————————————————————— uniq

const uniq: Command = {
  name: "uniq",
  summary: "Fusionne les lignes identiques qui se suivent (souvent après sort).",
  manual: {
    synopsis: ["uniq [-cdui] [fichier]"],
    description: [
      "uniq garde une seule fois les lignes identiques qui se suivent. C'est pourquoi on trie d'abord : sort | uniq.",
    ],
    options: [
      ["-c", "préfixe chaque ligne par son nombre d'apparitions (aussi --count)."],
      ["-d", "seulement les lignes répétées (aussi --repeated)."],
      ["-u", "seulement les lignes jamais répétées (aussi --unique)."],
      ["-i", "ignore la casse (aussi --ignore-case)."],
    ],
    notSimulated: "-f, -s, -w, et le fichier de sortie en second argument (utilise > fichier).",
    examples: [
      ["cut -d: -f7 /etc/passwd | sort | uniq -c", "combien de comptes par shell."],
      ["sort noms.txt | uniq -d", "les noms en double."],
    ],
    seeAlso: ["sort", "wc"],
  },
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
    const out = new TextOutput(ctx, "uniq");
    const flush = (line: string, n: number): boolean => {
      if (o.flags.has("d") && n < 2) return true;
      if (o.flags.has("u") && n > 1) return true;
      return out.add(o.flags.has("c") ? `${String(n).padStart(7, " ")} ${line}\n` : `${line}\n`);
    };
    let i = 0;
    while (i < ls.length) {
      const k = keyOf(ls[i]);
      let j = i + 1;
      while (j < ls.length && keyOf(ls[j]) === k) j++;
      tick(ctx, i);
      if (!flush(ls[i], j - i)) break;
      for (let t = i + 1; t <= j; t++) tick(ctx, t);
      i = j;
    }
    return out.result(read.errors);
  },
};

// ———————————————————————————————————————— cut

type Range = { lo: number; hi: number };

/**
 * Liste de `cut` (`1,3-5,7-`) : intervalles triés, fusionnés quand ils se chevauchent ou se touchent
 * (comme coreutils) ; message d'erreur de coreutils sinon.
 */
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
  ranges.sort((a, b) => a.lo - b.lo);
  const merged: Range[] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.lo <= last.hi + 1) last.hi = Math.max(last.hi, r.hi);
    else merged.push({ ...r });
  }
  return merged;
}

/**
 * Plages (1-based, incluses) retenues parmi `1..n` : les intervalles (ou leur complément) coupés à `n`.
 * Seuls les intervalles qui commencent avant `n` sont parcourus : le coût d'une ligne reste
 * proportionnel à sa longueur, quelle que soit la longueur de la liste.
 */
function runsFor(ranges: Range[], n: number, complement: boolean): Range[] {
  const runs: Range[] = [];
  if (!complement) {
    for (const r of ranges) {
      if (r.lo > n) break;
      runs.push({ lo: r.lo, hi: Math.min(r.hi, n) });
    }
    return runs;
  }
  let next = 1;
  for (const r of ranges) {
    if (r.lo > n) break;
    if (r.lo > next) runs.push({ lo: next, hi: r.lo - 1 });
    next = r.hi + 1;
  }
  if (next <= n) runs.push({ lo: next, hi: n });
  return runs;
}

const cut: Command = {
  name: "cut",
  summary: "Extrait des colonnes (champs, caractères) de chaque ligne.",
  manual: {
    synopsis: ["cut -d sep -f liste [fichier...]", "cut -c liste [fichier...]"],
    description: [
      "cut garde seulement certaines colonnes de chaque ligne. Une liste s'écrit 1, 1,7, 2-4 ou 3- (du 3e à la fin).",
      "Attention : cut ne fusionne pas les espaces successifs ; pour des colonnes alignées par des espaces, préfère awk.",
    ],
    options: [
      ["-d c", "séparateur des champs (une tabulation par défaut)."],
      ["-f liste", "champs à garder (aussi --fields=liste)."],
      ["-c liste", "caractères à garder (comme -b : des octets dans coreutils)."],
      ["-b liste", "octets à garder (aussi --bytes=liste)."],
      ["-s", "ignore les lignes sans séparateur (aussi --only-delimited)."],
      ["--complement", "garde tout sauf la liste."],
      ["--output-delimiter=texte", "séparateur des champs affichés."],
    ],
    examples: [
      ["cut -d: -f1,7 /etc/passwd", "le nom et le shell de chaque compte."],
      ["cut -c1-8 /etc/hostname", "les 8 premiers caractères."],
      ["cut -d: -f1 --complement /etc/group", "tout sauf le nom du groupe."],
    ],
    notSimulated: "-z.",
    seeAlso: ["awk", "paste", "column"],
  },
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
    const d = delim ?? "\t";
    const outDelim = o.values.get("o");
    const read = readInputs("cut", ctx, o.operands);
    if ("exitCode" in read) return read;
    const out = new TextOutput(ctx, "cut");
    let n = 0;
    let steps = 0;
    const step = () => {
      if (++steps % (64 * BUDGET_EVERY) === 0) checkBudget(ctx);
    };
    scan: for (const inp of read.inputs) {
      for (const line of splitLines(inp.content)) {
        tick(ctx, n++);
        if (kind === "f") {
          if (!line.includes(d)) {
            if (o.flags.has("s")) continue;
            if (!out.add(`${line}\n`)) break scan;
            continue;
          }
          const fields = line.split(d);
          let first = true;
          for (const r of runsFor(ranges, fields.length, complement)) {
            for (let i = r.lo; i <= r.hi; i++) {
              step();
              if (!first && !out.add(outDelim ?? d)) break scan;
              if (!out.add(fields[i - 1])) break scan;
              first = false;
            }
          }
          if (!out.add("\n")) break scan;
          continue;
        }
        // -b et -c : octets (coreutils ne gère pas les caractères multioctets).
        const bytes = toBytes(line);
        let first = true;
        for (const r of runsFor(ranges, bytes.length, complement)) {
          step();
          if (!first && outDelim !== undefined && !out.add(outDelim)) break scan;
          if (!out.add(fromBytes(bytes.subarray(r.lo - 1, r.hi)))) break scan;
          first = false;
        }
        if (!out.add("\n")) break scan;
      }
    }
    return out.result(read.errors);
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

/** Octets développés d'un ensemble de `tr` gardés au plus (ce qui dépasse ne sert qu'à l'appartenance). */
export const MAX_TR_SET = 65536;

interface TrSet {
  /** Octets dans l'ordre, au plus `MAX_TR_SET` (`truncated` sinon). */
  bytes: number[];
  truncated: boolean;
  /** Appartenance (tout l'ensemble, même au-delà de `MAX_TR_SET`). */
  members: Uint8Array;
  /** Classes rencontrées (`upper`, `lower`…). */
  classes: string[];
  /** `[c*]` de SET2 : position et octet de remplissage. */
  fill: { at: number; byte: number } | null;
}

/** Ensemble de `tr` développé en octets, borné (`[c*n]` avec un grand n ne remplit jamais la mémoire). */
function parseSet(spec: string, isSet2: boolean): TrSet {
  const set: TrSet = { bytes: [], truncated: false, members: new Uint8Array(256), classes: [], fill: null };
  const bytes = set.bytes;
  const classes = set.classes;
  const add = (b: number, count = 1) => {
    set.members[b] = 1;
    const room = MAX_TR_SET - bytes.length;
    if (count > room) set.truncated = true;
    for (let i = 0; i < Math.min(count, room); i++) bytes.push(b);
  };
  const addAll = (bs: Iterable<number>) => {
    for (const b of bs) add(b);
  };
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
        addAll(classBytes(cls[1]));
        k += cls[0].length - 1;
        continue;
      }
      if (cls) throw new TrError(`invalid character class ${q(cls[1])}`);
      const eq = k + 4 < chars.length && chars[k + 1].raw === "=" && chars[k + 3].raw === "=" && chars[k + 4].raw === "]";
      if (eq && !chars[k + 1].lit && !chars[k + 3].lit) {
        addAll(chars[k + 2].b);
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
            if (set.fill) throw new TrError("only one [c*] repeat construct may appear in string2");
            set.members[byte] = 1;
            set.fill = { at: bytes.length, byte };
          } else add(byte, n);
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
      addAll(c.b.slice(0, -1));
      for (let b = lo; b <= hi; b++) add(b);
      addAll(chars[k + 2].b.slice(1));
      k += 2;
      continue;
    }
    addAll(c.b);
  }
  return set;
}

const tr: Command = {
  name: "tr",
  summary: "Remplace ou supprime des caractères (entrée par un pipe).",
  manual: {
    synopsis: ["tr [-cdst] ensemble1 [ensemble2]"],
    description: [
      "tr transforme des caractères un par un : chaque caractère de ensemble1 devient celui de même rang dans ensemble2. tr lit seulement ce qu'on lui envoie par un tube (ou avec < fichier), jamais un nom de fichier.",
      "Plages : a-z, 0-9. Classes : [:lower:] [:upper:] [:digit:] [:alpha:] [:alnum:] [:space:] [:punct:]. Séquences : \\n (fin de ligne), \\t (tabulation), \\\\.",
    ],
    options: [
      ["-d", "supprime les caractères de ensemble1 (aussi --delete)."],
      ["-s", "fusionne les répétitions d'un même caractère (aussi --squeeze-repeats)."],
      ["-c", "prend le complément de ensemble1 : tous les autres caractères (aussi -C, --complement)."],
      ["-t", "raccourcit ensemble1 à la longueur de ensemble2 (aussi --truncate-set1)."],
    ],
    examples: [
      ["echo bonjour | tr a-z A-Z", "met en majuscules."],
      ["tr -d '\\r' < windows.txt > unix.txt", "supprime les retours chariot Windows."],
      ["tr -s ' ' < colonnes.txt", "fusionne les espaces successifs."],
      ["echo 'Uryyb' | tr 'A-Za-z' 'N-ZA-Mn-za-m'", "ROT13 : décale chaque lettre de 13."],
    ],
    seeAlso: ["sed", "cut"],
  },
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
    if (translating && set1.truncated && !complement) {
      return { stdout: "", stderr: `tr: (CyberLab) ENSEMBLE1 limité à ${MAX_TR_SET} caractères une fois développé`, exitCode: 1 };
    }
    const in1 = set1.members;
    // -c : le complément, dans l'ordre des octets.
    const s1 = complement ? Array.from({ length: 256 }, (_, b) => b).filter((b) => !in1[b]) : set1.bytes;
    const member1 = complement ? Uint8Array.from(in1, (m) => 1 - m) : in1;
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
    const squeezeSet = squeeze ? (set2 ? set2.members : member1) : new Uint8Array(256);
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
    const result = new TextOutput(ctx, "tr");
    result.add(fromBytes(out.subarray(0, len)));
    return result.result([]);
  },
};

// ———————————————————————————————————————— tee

const tee: Command = {
  name: "tee",
  summary: "Recopie son entrée à l'écran et dans des fichiers.",
  manual: {
    synopsis: ["tee [-ai] fichier..."],
    description: [
      "tee recopie ce qu'il reçoit par un tube à l'écran et dans des fichiers : tu gardes une trace de la sortie tout en la laissant continuer. Il faut le droit d'écriture sur le fichier (ou sur son dossier pour le créer).",
    ],
    options: [
      ["-a", "ajoute à la fin des fichiers au lieu de les remplacer (aussi --append)."],
      ["-i", "ignore Ctrl+C (aussi --ignore-interrupts)."],
    ],
    examples: [
      ["nmap 10.10.0.10 | tee scan.txt", "affiche le scan et l'enregistre."],
      ["grep Failed /var/log/auth.log | tee -a echecs.txt", "ajoute les échecs au fichier."],
    ],
    notSimulated: "-p, --output-error.",
    seeAlso: ["cat"],
  },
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
    const out = new TextOutput(ctx, "tee");
    out.add(content);
    return out.result(errors);
  },
};

// ———————————————————————————————————————— rev, nl

const rev: Command = {
  name: "rev",
  summary: "Écrit chaque ligne à l'envers.",
  manual: {
    synopsis: ["rev [fichier...]"],
    description: ["rev écrit chaque ligne à l'envers, caractère par caractère. Sans fichier, il lit ce qu'on lui envoie par un tube."],
    examples: [
      ["echo bonjour | rev", "affiche ruojnob."],
      ["rev indice.txt", "lit un message écrit à l'envers."],
      ["echo a.b.example.com | rev | cut -d. -f1-2 | rev", "les deux derniers morceaux d'un nom de domaine."],
    ],
    seeAlso: ["tr", "cut"],
  },
  run(ctx) {
    for (const a of ctx.argv.slice(1)) if (a.startsWith("-") && a !== "-") return unsupportedOption("rev", a);
    const read = readInputs("rev", ctx, ctx.argv.slice(1), { error: (name, e) => `rev: cannot open ${name}: ${vfsMessage(e.code)}` });
    if ("exitCode" in read) return read;
    const out = new TextOutput(ctx, "rev");
    let n = 0;
    scan: for (const inp of read.inputs) {
      const parts = inp.content.split("\n");
      for (let i = 0; i < parts.length; i++) {
        tick(ctx, n++);
        if (!out.add([...parts[i]].reverse().join("") + (i < parts.length - 1 ? "\n" : ""))) break scan;
      }
    }
    return out.result(read.errors);
  },
};

const nl: Command = {
  name: "nl",
  summary: "Numérote les lignes d'un fichier.",
  manual: {
    synopsis: ["nl [-b a|t|n] [-n ln|rn|rz] [-w n] [-s sep] [-v début] [-i pas] [fichier...]"],
    description: [
      "nl numérote les lignes d'un fichier ; par défaut, seulement les lignes non vides. cat -n fait presque pareil.",
    ],
    options: [
      ["-b a", "numérote toutes les lignes (t : non vides, par défaut ; n : aucune ; aussi --body-numbering=)."],
      ["-n rz", "numéros complétés par des zéros (ln : alignés à gauche, rn : à droite ; aussi --number-format=)."],
      ["-w n", "largeur du numéro, 6 par défaut (aussi --number-width=n)."],
      ["-s sep", "texte entre le numéro et la ligne, une tabulation par défaut (aussi --number-separator=sep)."],
      ["-v n", "premier numéro (aussi --starting-line-number=n)."],
      ["-i n", "pas entre deux numéros (aussi --line-increment=n)."],
    ],
    examples: [
      ["nl /etc/hosts", "numérote les lignes non vides."],
      ["nl -b a -w 3 /etc/passwd", "toutes les lignes, numéros sur 3 caractères."],
    ],
    notSimulated: "les sections (en-tête, pied : -h, -f, -d), -l, -p.",
    seeAlso: ["cat"],
  },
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
    const out = new TextOutput(ctx, "nl");
    let num = start;
    let n = 0;
    scan: for (const inp of read.inputs) {
      const parts = inp.content.split("\n");
      for (let i = 0; i < parts.length; i++) {
        const line = parts[i];
        const eol = i < parts.length - 1;
        if (!eol && line === "") break;
        tick(ctx, n++);
        const numbered = style === "a" || (style === "t" && line !== "");
        let ok: boolean;
        if (numbered) {
          const s = String(num);
          ok = out.add(format === "ln" ? s.padEnd(width, " ") : format === "rz" ? (num < 0 ? `-${s.slice(1).padStart(width - 1, "0")}` : s.padStart(width, "0")) : s.padStart(width, " ")) && out.add(sep);
          num += incr;
        } else ok = out.add(blank);
        if (!ok || !out.add(line + (eol ? "\n" : ""))) break scan;
      }
    }
    return out.result(read.errors);
  },
};

// ———————————————————————————————————————— column

const column: Command = {
  name: "column",
  summary: "Aligne un texte en tableau (column -t).",
  manual: {
    synopsis: ["column -t [-s séparateurs] [-o sep] [fichier...]"],
    description: [
      "column -t découpe chaque ligne en colonnes et les aligne en tableau : c'est plus lisible pour /etc/passwd ou la sortie de cut.",
    ],
    options: [
      ["-t", "tableau : chaque ligne est découpée en colonnes, alignées (aussi --table)."],
      ["-s sep", "caractères qui séparent les colonnes à l'entrée, les blancs par défaut (aussi --separator=sep)."],
      ["-o sep", "séparateur des colonnes à la sortie, deux espaces par défaut (aussi --output-separator=sep)."],
    ],
    notSimulated: "column sans -t (remplissage selon la largeur de l'écran), -x, -c, -N, -J.",
    examples: [
      ["column -t -s: /etc/passwd", "les comptes en tableau."],
      ["cut -d: -f1,3,7 /etc/passwd | column -t -s:", "nom, uid et shell, alignés."],
    ],
    seeAlso: ["cut", "paste"],
  },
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
    // Cellules et leur largeur (caractères), ligne par ligne ; séparateurs successifs fusionnés, lignes
    // vides ignorées (util-linux).
    const rows: { cells: string[]; widths: number[] }[] = [];
    const sepSet = new Set(seps);
    const widths: number[] = [];
    let n = 0;
    for (const inp of read.inputs) {
      for (const line of splitLines(inp.content)) {
        tick(ctx, n++);
        const cells: string[] = [];
        const cw: number[] = [];
        let start = -1;
        let width = 0;
        const end = (k: number) => {
          if (start === -1) return;
          cw.push(width);
          widths[cells.length] = Math.max(widths[cells.length] ?? 0, width);
          cells.push(line.slice(start, k));
          start = -1;
          width = 0;
        };
        for (let k = 0; k < line.length; k++) {
          const code = line.charCodeAt(k);
          const isLow = code >= 0xdc00 && code <= 0xdfff;
          const ch = code >= 0xd800 && code <= 0xdbff ? line.slice(k, k + 2) : line[k];
          if (!isLow && sepSet.has(ch)) end(k);
          else {
            if (start === -1) start = k;
            if (!isLow) width++;
          }
        }
        end(line.length);
        if (cells.length > 0) rows.push({ cells, widths: cw });
      }
    }
    // Ligne par ligne, cellule par cellule : la sortie s'arrête dès qu'elle est pleine.
    const out = new TextOutput(ctx, "column");
    scan: for (let r = 0; r < rows.length; r++) {
      tick(ctx, r);
      const { cells, widths: cw } = rows[r];
      for (let i = 0; i < cells.length; i++) {
        const last = i === cells.length - 1;
        if (!out.add(cells[i]) || !out.add(last ? "\n" : " ".repeat(widths[i] - cw[i]) + outSep)) break scan;
      }
    }
    return out.result(read.errors);
  },
};

// ———————————————————————————————————————— seq

const SEQ_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
/** Chiffres d'un nombre de `seq` au plus (avec le signe et le point). */
export const MAX_SEQ_DIGITS = 64;

const seq: Command = {
  name: "seq",
  summary: "Affiche une suite de nombres.",
  manual: {
    synopsis: ["seq [-w] [-s sep] [premier [pas]] dernier"],
    description: [
      "seq affiche une suite de nombres, un par ligne : de 1 (ou premier) à dernier, en avançant de 1 (ou pas). Pratique dans une boucle for.",
    ],
    options: [
      ["-w", "même largeur pour tous les nombres, avec des zéros devant (aussi --equal-width)."],
      ["-s sep", "séparateur entre les nombres, un retour à la ligne par défaut (aussi --separator=sep)."],
    ],
    notSimulated: "-f (format printf).",
    examples: [
      ["seq 5", "1 2 3 4 5, un par ligne."],
      ["seq 0 5 20", "0 5 10 15 20."],
      ["seq -w 1 10", "01 02 … 10."],
      ["for i in $(seq 1 3); do echo serveur$i; done", "serveur1, serveur2, serveur3."],
    ],
    seeAlso: ["for", "printf"],
  },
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
    // Grands nombres exacts (BigInt) : leur longueur est bornée pour que chaque calcul reste immédiat.
    if (nums.some((n) => n.length > MAX_SEQ_DIGITS)) return { stdout: "", stderr: `seq: (CyberLab) nombres limités à ${MAX_SEQ_DIGITS} chiffres`, exitCode: 1 };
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
    // Chaque nombre (et son séparateur) dépense le travail de la ligne ; la sortie s'arrête pleine.
    const out = new TextOutput(ctx, "seq");
    let i = 0;
    for (let v = first; step > BigInt(0) ? v <= last : v >= last; v += step) {
      if (++i % BUDGET_EVERY === 0) checkBudget(ctx);
      if (!out.add(i > 1 ? sep : "") || !out.add(pad(fmt(v)))) break;
    }
    if (i > 0) out.add("\n");
    return out.result([]);
  },
};

// ———————————————————————————————————————— paste, comm

const paste: Command = {
  name: "paste",
  summary: "Colle les lignes de plusieurs fichiers côte à côte.",
  manual: {
    synopsis: ["paste [-s] [-d séparateurs] [fichier...]"],
    description: [
      "paste réunit les lignes de même rang de plusieurs fichiers, séparées par une tabulation. Avec - à la place d'un nom, il lit l'entrée standard.",
    ],
    options: [
      ["-d liste", "séparateurs à utiliser, à tour de rôle, au lieu de la tabulation (aussi --delimiters=liste)."],
      ["-s", "met toutes les lignes d'un fichier sur une seule ligne (aussi --serial)."],
    ],
    examples: [
      ["paste noms.txt mots_de_passe.txt", "noms et mots de passe côte à côte."],
      ["cut -d: -f1 /etc/passwd | paste -sd,", "tous les comptes sur une ligne, séparés par des virgules."],
      ["cat /etc/hosts | paste - -", "deux lignes par ligne."],
    ],
    notSimulated: "-z.",
    seeAlso: ["cut", "column"],
  },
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
    // Champ par champ, séparateur par séparateur : la sortie s'arrête dès qu'elle est pleine.
    const out = new TextOutput(ctx, "paste");
    let n = 0;
    if (o.flags.has("s")) {
      scan: for (const ls of sources) {
        const ln = ls ?? stdinLines.slice(stdinPos);
        if (ls === null) stdinPos = stdinLines.length;
        for (let i = 0; i < ln.length; i++) {
          tick(ctx, n++);
          if (!out.add(i > 0 ? ds[(i - 1) % ds.length] : "") || !out.add(ln[i])) break scan;
        }
        if (!out.add("\n")) break;
      }
      return out.result(read.errors);
    }
    const pos = sources.map(() => 0);
    scan: for (;;) {
      // Une ligne n'est écrite que si au moins une entrée en a encore une.
      if (!sources.some((ls, f) => (ls === null ? stdinPos < stdinLines.length : pos[f] < ls.length))) break;
      for (let f = 0; f < sources.length; f++) {
        tick(ctx, n++);
        const ls = sources[f];
        let line = "";
        if (ls === null) {
          if (stdinPos < stdinLines.length) line = stdinLines[stdinPos++];
        } else if (pos[f] < ls.length) line = ls[pos[f]++];
        if (!out.add(f > 0 ? ds[(f - 1) % ds.length] : "") || !out.add(line)) break scan;
      }
      if (!out.add("\n")) break;
    }
    return out.result(read.errors);
  },
};

const comm: Command = {
  name: "comm",
  summary: "Compare deux fichiers triés ligne à ligne.",
  manual: {
    synopsis: ["comm [-123] fichier1 fichier2"],
    description: [
      "comm compare deux listes triées (passe-les d'abord par sort) et affiche trois colonnes : les lignes seulement dans fichier1, seulement dans fichier2, et dans les deux.",
    ],
    options: [
      ["-1", "cache la colonne 1 (lignes seulement dans fichier1)."],
      ["-2", "cache la colonne 2 (lignes seulement dans fichier2)."],
      ["-3", "cache la colonne 3 (lignes communes)."],
    ],
    examples: [
      ["comm -12 avant.txt apres.txt", "les lignes communes aux deux listes."],
      ["comm -13 avant.txt apres.txt", "les lignes nouvelles dans apres.txt."],
    ],
    notSimulated: "--check-order, --output-delimiter, -z.",
    seeAlso: ["diff", "sort", "uniq"],
  },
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
    const out = new TextOutput(ctx, "comm");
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
        if (show[0] && !out.add(`${prefix[0]}${a[i]}\n`)) break;
        i++;
      } else if (c > 0) {
        checkOrder(b, j, 1);
        if (show[1] && !out.add(`${prefix[1]}${b[j]}\n`)) break;
        j++;
      } else {
        checkOrder(a, i, 0);
        checkOrder(b, j, 1);
        if (show[2] && !out.add(`${prefix[2]}${a[i]}\n`)) break;
        i++;
        j++;
      }
    }
    if (errors.length > 0) errors.push("comm: input is not in sorted order");
    return out.result([...read.errors, ...errors]);
  },
};

// ———————————————————————————————————————— strings, xxd

const strings: Command = {
  name: "strings",
  summary: "Affiche les suites de caractères lisibles d'un fichier (binaire).",
  manual: {
    synopsis: ["strings [-a] [-n n] [fichier...]"],
    description: [
      "strings cherche le texte lisible caché dans un fichier binaire (programme, image…) : mots de passe écrits en dur, adresses, messages. Il affiche chaque suite d'au moins 4 caractères lisibles.",
    ],
    options: [
      ["-n n", "longueur minimale d'une suite, 4 par défaut (aussi --bytes=n)."],
      ["-a", "lit tout le fichier (c'est déjà le cas ; aussi --all)."],
    ],
    notSimulated: "-t (position), -e (encodage), -f.",
    examples: [
      ["strings /usr/bin/ls | head", "les premiers textes d'un programme."],
      ["strings -n 8 sauvegarde.bin | grep -i pass", "un mot de passe caché dans un binaire ?"],
    ],
    seeAlso: ["file", "xxd", "grep"],
  },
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
    const out = new TextOutput(ctx, "strings");
    scan: for (const inp of read.inputs) {
      const bytes = toBytes(inp.content);
      let start = -1;
      for (let i = 0; i <= bytes.length; i++) {
        if (i % (64 * BUDGET_EVERY) === 0) checkBudget(ctx);
        const b = bytes[i];
        const printable = i < bytes.length && ((b >= 32 && b <= 126) || b === 9);
        if (printable && start === -1) start = i;
        if (!printable && start !== -1) {
          if (i - start >= min && !out.add(fromBytes(bytes.subarray(start, i)) + "\n")) break scan;
          start = -1;
        }
      }
    }
    return out.result(read.errors);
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
  manual: {
    synopsis: ["xxd [-pu] [-l n] [-s n] [-c n] [-g n] [fichier]"],
    description: [
      "xxd montre les octets exacts d'un fichier : à gauche la position, au milieu les octets en hexadécimal, à droite les caractères lisibles (un point pour les autres). Les premiers octets révèlent souvent le vrai type d'un fichier.",
    ],
    options: [
      ["-l n", "seulement les n premiers octets."],
      ["-s n", "commence à l'octet n."],
      ["-c n", "n octets par ligne (16 par défaut)."],
      ["-g n", "octets par groupe (2 par défaut)."],
      ["-p", "hexadécimal brut, sans position ni texte (aussi --plain, --ps)."],
      ["-u", "lettres hexadécimales en majuscules."],
    ],
    notSimulated: "-r (reconstruire un fichier depuis l'hexadécimal), -i, -b, -e.",
    examples: [
      ["echo -n CyberLab | xxd", "les 8 octets du mot."],
      ["xxd -l 16 /bin/ls", "l'en-tête d'un programme (7f 45 4c 46 : ELF)."],
    ],
    seeAlso: ["file", "strings", "base64"],
  },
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
    const out = new TextOutput(ctx, "xxd");
    if (plain) {
      let k = 0;
      for (let i = 0; i < bytes.length; i += cols) {
        if (k++ % BUDGET_EVERY === 0) checkBudget(ctx);
        // Ligne par morceaux de 4 096 octets : une très large ligne (-c) reste bornée par la sortie.
        let ok = true;
        for (let p = i; p < Math.min(bytes.length, i + cols) && ok; p += 4096) ok = out.add(Array.from(bytes.subarray(p, Math.min(p + 4096, i + cols)), hexOf).join(""));
        if (!ok || !out.add("\n")) break;
      }
      return out.result([]);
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
      if (!out.add(line.join("") + "\n")) break;
    }
    return out.result([]);
  },
};

// ———————————————————————————————————————— split (non simulé)

const split: Command = {
  name: "split",
  summary: "Découpe un fichier en morceaux (non simulé dans CyberLab).",
  manual: {
    synopsis: ["split [options] fichier [préfixe]"],
    description: [
      "Sur un vrai Linux, split découpe un gros fichier en morceaux (xaa, xab…). Dans CyberLab, split n'est pas simulé : pour prendre une partie d'un fichier, utilise head, tail ou sed.",
    ],
    notSimulated: "split et toutes ses options.",
    examples: [
      ["head -n 100 /var/log/auth.log > debut.txt", "les 100 premières lignes dans un fichier."],
      ["sed -n '101,200p' /var/log/auth.log", "les lignes 101 à 200."],
    ],
    seeAlso: ["head", "tail", "sed"],
  },
  run() {
    return { stdout: "", stderr: "split: (CyberLab) split n'est pas simulé : utilise head -n N ou tail -n +N pour prendre une partie d'un fichier.", exitCode: 1 };
  },
};

export const textUtilCommands: Command[] = [wc, sort, uniq, cut, tr, tee, rev, nl, column, seq, paste, comm, strings, xxd, split];
