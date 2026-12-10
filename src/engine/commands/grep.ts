import { VfsError, vfsMessage, type NodeInfo } from "../world/vfs";
import { baseName, joinShown, lines } from "./fileutil";
import { unsupportedOption } from "./fs";
import { checkBudget, INPUT_LIMIT_NOTICE, MAX_FILE_ARGS, MAX_INPUT, MAX_OUTPUT, spendWork, tooManyArgs, workNotice } from "./limits";
import { compileGrep, RegexError, type GrepRegex, type RegexMode } from "./regex";
import { chargeText, readFile, splitLines, TextOutput, textWorkNotice } from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";
import { matchPattern } from "../shell/glob";

/**
 * `grep` de GNU (3.7) : BRE par défaut, `-E`, `-F` ; sélection (`-v -w -x -i`), sorties (`-n -c -l -L
 * -o -q -h -H`, contexte `-A -B -C`), `-m`, `-r`/`-R` (avec `--include`, `--exclude`, `--exclude-dir`).
 * Fichiers lus avec l'identité du shell : un fichier ou un dossier illisible donne `grep: f: Permission
 * denied` sans rien révéler de son contenu (ni des noms d'un dossier illisible), code 2. Chaque fichier
 * lu émet `file_read` ; chaque nœud parcouru et chaque fichier lu dépensent le travail de la ligne.
 * Les couleurs (`--color`, sauf `never`) ne sont pas simulées.
 */

/**
 * Travail maximal par ligne : longueur de la ligne × taille du programme. Un test() n'est pas
 * interruptible ; au pire (DFA de re2js qui s'effondre), 5e6 unités coûtent quelques centaines de
 * millisecondes, ce qui borne l'écart entre deux contrôles du budget.
 */
const MAX_REGEX_LINE_WORK = 5e6;
/**
 * Travail maximal de `-o` sur une ligne, compté sur le texte réellement lu (voir `matchesOf`) : moins
 * d'une demi-seconde dans le pire cas ; une extraction réaliste (URL d'une page minifiée de 200 Ko,
 * `grep -o .` sur 300 Ko) en est très loin.
 */
const MAX_ONLY_LINE_WORK = 5e7;
/** Travail compté de `-o` pour une unité du travail de la ligne de commande. */
const ONLY_WORK_PER_UNIT = 2048;
const LINE_TOO_COSTLY = "(CyberLab) motif trop coûteux pour une ligne aussi longue";
const STDIN_NAME = "(standard input)";

interface GrepOptions {
  mode: RegexMode;
  ignoreCase: boolean;
  invert: boolean;
  word: boolean;
  line: boolean;
  numbers: boolean;
  count: boolean;
  list: boolean;
  listMissing: boolean;
  only: boolean;
  quiet: boolean;
  silent: boolean;
  recursive: boolean;
  deref: boolean;
  /** `true` (-H), `false` (-h), `undefined` : selon le nombre de fichiers. */
  withName?: boolean;
  after: number;
  before: number;
  max: number;
  include: string[];
  exclude: string[];
  excludeDir: string[];
  patterns: string[] | null;
  patternFiles: string[];
}

const FLAGS: Record<string, (o: GrepOptions) => void> = {
  i: (o) => (o.ignoreCase = true),
  y: (o) => (o.ignoreCase = true),
  v: (o) => (o.invert = true),
  w: (o) => (o.word = true),
  x: (o) => (o.line = true),
  n: (o) => (o.numbers = true),
  c: (o) => (o.count = true),
  l: (o) => (o.list = true),
  L: (o) => (o.listMissing = true),
  o: (o) => (o.only = true),
  q: (o) => (o.quiet = true),
  s: (o) => (o.silent = true),
  r: (o) => (o.recursive = true),
  R: (o) => {
    o.recursive = true;
    o.deref = true;
  },
  h: (o) => (o.withName = false),
  H: (o) => (o.withName = true),
  E: (o) => (o.mode = "E"),
  F: (o) => (o.mode = "F"),
  G: (o) => (o.mode = "G"),
};

const LONG_FLAGS: Record<string, string> = {
  "--ignore-case": "i",
  "--invert-match": "v",
  "--word-regexp": "w",
  "--line-regexp": "x",
  "--line-number": "n",
  "--count": "c",
  "--files-with-matches": "l",
  "--files-without-match": "L",
  "--only-matching": "o",
  "--quiet": "q",
  "--silent": "q",
  "--no-messages": "s",
  "--recursive": "r",
  "--dereference-recursive": "R",
  "--no-filename": "h",
  "--with-filename": "H",
  "--extended-regexp": "E",
  "--fixed-strings": "F",
  "--basic-regexp": "G",
};

const LONG_VALUED: Record<string, string> = {
  "--regexp": "e",
  "--file": "f",
  "--max-count": "m",
  "--after-context": "A",
  "--before-context": "B",
  "--context": "C",
  "--include": "include",
  "--exclude": "exclude",
  "--exclude-dir": "exclude-dir",
};

const fail = (stderr: string, exitCode = 2): CommandResult => ({ stdout: "", stderr, exitCode });

/** Applique une option à valeur ; un message d'erreur de grep si la valeur est invalide. */
function setValue(o: GrepOptions, key: string, v: string): string | null {
  const num = (what: string) => {
    if (!/^\d+$/.test(v)) return `grep: ${v}: ${what}`;
    return null;
  };
  switch (key) {
    case "e":
      (o.patterns ??= []).push(...v.split("\n"));
      return null;
    case "f":
      o.patternFiles.push(v);
      return null;
    case "m": {
      if (!/^-?\d+$/.test(v)) return "grep: invalid max count";
      const n = Number(v);
      o.max = n < 0 ? Infinity : n;
      return null;
    }
    case "A":
    case "B":
    case "C": {
      const err = num("invalid context length argument");
      if (err) return err;
      const n = Math.min(Number(v), MAX_OUTPUT);
      if (key !== "B") o.after = n;
      if (key !== "A") o.before = n;
      return null;
    }
    case "include":
      o.include.push(v);
      return null;
    case "exclude":
      o.exclude.push(v);
      return null;
    default:
      o.excludeDir.push(v);
      return null;
  }
}

/** Options de grep (n'importe où avant `--`, comme GNU) ; les opérandes restants. */
function parseGrep(args: string[]): { o: GrepOptions; operands: string[] } | CommandResult {
  const o: GrepOptions = {
    mode: "G",
    ignoreCase: false,
    invert: false,
    word: false,
    line: false,
    numbers: false,
    count: false,
    list: false,
    listMissing: false,
    only: false,
    quiet: false,
    silent: false,
    recursive: false,
    deref: false,
    after: 0,
    before: 0,
    max: Infinity,
    include: [],
    exclude: [],
    excludeDir: [],
    patterns: null,
    patternFiles: [],
  };
  const operands: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      operands.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq === -1 ? a : a.slice(0, eq);
      if (name === "--color" || name === "--colour") {
        if (eq !== -1 && a.slice(eq + 1) === "never") continue;
        return unsupportedOption("grep", a);
      }
      if (eq === -1 && Object.hasOwn(LONG_FLAGS, a)) {
        FLAGS[LONG_FLAGS[a]](o);
        continue;
      }
      if (Object.hasOwn(LONG_VALUED, name)) {
        const v: string | undefined = eq === -1 ? args[++i] : a.slice(eq + 1);
        if (v === undefined) return fail(`grep: option '${name}' requires an argument\nUsage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.`);
        const err = setValue(o, LONG_VALUED[name], v);
        if (err) return fail(err);
        continue;
      }
      return unsupportedOption("grep", name);
    }
    if (!a.startsWith("-") || a === "-") {
      operands.push(a);
      continue;
    }
    // `-5` : contexte de 5 lignes.
    const digits = /^-(\d+)$/.exec(a);
    if (digits) {
      setValue(o, "C", digits[1]);
      continue;
    }
    for (let j = 1; j < a.length; j++) {
      const ch = a[j];
      if ("efmABC".includes(ch)) {
        const v = j + 1 < a.length ? a.slice(j + 1) : args[++i];
        if (v === undefined) return fail(`grep: option requires an argument -- '${ch}'\nUsage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.`);
        const err = setValue(o, ch, v);
        if (err) return fail(err);
        break;
      }
      const flag = FLAGS[ch];
      if (!flag) return unsupportedOption("grep", `-${ch}`);
      flag(o);
    }
  }
  return { o, operands };
}

/** Motif de nom de fichier (`--include='*.conf'`) : `*`, `?`, `[…]`, `\` protège le caractère suivant. */
function globMatch(glob: string, name: string): boolean {
  const chars: { c: string; q: boolean }[] = [];
  for (let i = 0; i < glob.length; i++) {
    if (glob[i] === "\\" && i + 1 < glob.length) chars.push({ c: glob[++i], q: true });
    else chars.push({ c: glob[i], q: false });
  }
  return matchPattern(chars, name);
}

interface Search {
  ctx: CommandContext;
  o: GrepOptions;
  regex: GrepRegex | null;
  out: TextOutput;
  errors: string[];
  /** Erreur de fichier (code 2). */
  failed: boolean;
  found: boolean;
  /** Arrêt de toute la recherche (`-q` trouvé, sortie pleine, ligne trop coûteuse, travail épuisé). */
  done: boolean;
  costly: boolean;
  /** Travail de la ligne épuisé (message déjà ajouté). */
  stopped: boolean;
  /** Une ligne a été écrite (séparateur `--` entre groupes de contexte, même d'un fichier à l'autre). */
  printedAny: boolean;
  inputTotal: number;
  /** Mode `-h`/`-H` résolu : `"dirs"` = seulement les fichiers trouvés en parcourant un dossier. */
  withName: boolean | "dirs";
  stdinUsed: boolean;
}

function fileError(s: Search, shown: string, code: string): void {
  s.failed = true;
  if (!s.o.silent) s.errors.push(`grep: ${shown}: ${code}`);
}

/**
 * Texte d'une ligne qui retient la position la plus lointaine lue par re2js (Ruling P7-R15). re2js
 * accepte un objet `String` et ne lit le texte UTF-16 que par `charCodeAt` et `indexOf` (préfiltre
 * littéral) : la portée mesurée est exacte et déterministe (la même en jeu et au rejeu).
 */
class ScanString extends String {
  max = 0;
  private readonly text: string;

  constructor(text: string) {
    super(text);
    this.text = text;
  }

  override charCodeAt(i: number): number {
    if (i > this.max) this.max = i;
    return this.text.charCodeAt(i);
  }

  override indexOf(needle: string, from?: number): number {
    const k = this.text.indexOf(needle, from);
    const reach = k === -1 ? this.text.length : k + needle.length;
    if (reach > this.max) this.max = reach;
    return k;
  }
}

/** Coût fixe d'une recherche (préparation de l'automate), en plus du texte parcouru. */
const FIND_OVERHEAD = 64;

/**
 * Toutes les correspondances non vides d'une ligne (`-o`), passées à `emit` (faux : arrêt). Une
 * recherche peut parcourir la ligne bien au-delà de sa correspondance (`\(x*y\)*` sur des x :
 * correspondance vide, mais l'automate reste vivant jusqu'au bout) : chacune est comptée sur le texte
 * réellement lu, (portée − position + 1) × taille du programme + `FIND_OVERHEAD`, et la ligne est
 * refusée au-delà de `MAX_ONLY_LINE_WORK`. Une seule recherche coûte au plus longueur × taille, déjà
 * bornée par `MAX_REGEX_LINE_WORK`. Si re2js lisait le texte autrement (portée mesurée en deçà de la
 * fin de la correspondance), la recherche est comptée au pire, jusqu'au bout de la ligne. Faux si la
 * ligne est trop coûteuse.
 */
function matchesOf(s: Search, regex: GrepRegex, line: string, emit: (m: string) => boolean): boolean {
  const scan = new ScanString(line);
  const m = regex.re.matcher(scan as unknown as string);
  let pos = 0;
  let work = 0;
  let charged = 0;
  let finds = 0;
  while (pos <= line.length) {
    if (++finds % 16 === 0) checkBudget(s.ctx);
    scan.max = pos;
    const found = m.find(pos);
    const end0 = found ? m.end(0) : pos;
    const reach = scan.max + 1 < end0 ? line.length : Math.min(scan.max, line.length);
    work += (reach - pos + 1) * regex.size + FIND_OVERHEAD;
    if (work > MAX_ONLY_LINE_WORK) return false;
    // Le même travail compté dépense aussi celui de la ligne de commande : beaucoup de lignes coûteuses
    // à la suite s'arrêtent avec le message de travail épuisé.
    const units = Math.floor(work / ONLY_WORK_PER_UNIT) - charged;
    if (units > 0) {
      charged += units;
      if (!spendWork(s.ctx, units)) {
        s.errors.push(textWorkNotice("grep"));
        s.stopped = true;
        s.done = true;
        return true;
      }
    }
    if (!found) break;
    const start = m.start(regex.group);
    const end = m.end(regex.group);
    if (end > start && !emit(line.slice(start, end))) return true;
    // Correspondance vide : on avance d'un caractère après son début.
    pos = end > start ? end : Math.max(start, pos) + 1;
  }
  return true;
}

/** Ajoute à la sortie ; faux (et fin de la recherche) quand elle est pleine ou le travail épuisé. */
function put(s: Search, text: string): boolean {
  if (s.out.add(text)) return true;
  s.done = true;
  return false;
}

/** Cherche dans le contenu d'une entrée ; `name` : nom affiché. */
function searchContent(s: Search, name: string, content: string, showName: boolean): void {
  const { o, ctx } = s;
  if (s.inputTotal >= MAX_INPUT) {
    s.errors.push(INPUT_LIMIT_NOTICE);
    s.done = true;
    return;
  }
  if (!chargeText(ctx, content.length)) {
    s.errors.push(textWorkNotice("grep"));
    s.stopped = true;
    s.done = true;
    return;
  }
  s.inputTotal += content.length;
  const binary = content.includes("\0");
  const ls = splitLines(content);
  const prefix = (i: number, sep: string) => `${showName ? name + sep : ""}${o.numbers ? `${i + 1}${sep}` : ""}`;
  // Sortie des lignes : ni avec -c/-l/-L/-q, ni pour un fichier binaire (un message à la place).
  const quietOut = o.count || o.list || o.listMissing || o.quiet;
  const printLines = !quietOut && !binary;
  const context = printLines && !o.only;
  let selected = 0;
  let lastPrinted = -1;
  let afterLeft = 0;
  const emit = (i: number, sep: string, text: string) => {
    const gap = lastPrinted === -1 ? s.printedAny : lastPrinted !== i - 1;
    if (context && (o.before > 0 || o.after > 0) && gap && !put(s, "--\n")) return false;
    s.printedAny = true;
    lastPrinted = i;
    return put(s, prefix(i, sep)) && put(s, `${text}\n`);
  };
  for (let i = 0; i < ls.length; i++) {
    const line = ls[i];
    if (selected >= o.max) {
      // Après la dernière ligne demandée (-m), le contexte qui suit est encore affiché.
      if (!context || afterLeft === 0) break;
    }
    if (s.regex && line.length * s.regex.size > MAX_REGEX_LINE_WORK) {
      s.costly = true;
      s.done = true;
      return;
    }
    // Avant chaque ligne : une seule ligne peut coûter cher (DFA qui s'effondre), et le contrôle ne coûte qu'un Date.now().
    checkBudget(ctx);
    const hit = (s.regex !== null && s.regex.re.test(line)) !== o.invert;
    if (!hit || selected >= o.max) {
      if (context && afterLeft > 0) {
        if (!emit(i, "-", line)) return;
        afterLeft--;
      }
      continue;
    }
    selected++;
    s.found = true;
    if (o.quiet) {
      s.done = true;
      return;
    }
    if (o.list || o.listMissing) break;
    if (!printLines) continue;
    if (o.only) {
      if (!o.invert && s.regex && !matchesOf(s, s.regex, line, (m) => put(s, prefix(i, ":")) && put(s, `${m}\n`))) {
        s.costly = true;
        s.done = true;
        return;
      }
      if (s.done) return;
    } else {
      for (let k = Math.max(lastPrinted + 1, i - o.before); k < i; k++) if (!emit(k, "-", ls[k])) return;
      if (!emit(i, ":", line)) return;
      afterLeft = o.after;
    }
  }
  // Comme GNU, -l et -L l'emportent sur -c.
  if (o.count && !o.list && !o.listMissing && !put(s, `${showName ? name + ":" : ""}${selected}\n`)) return;
  if (o.list && selected > 0 && !put(s, `${name}\n`)) return;
  if (o.listMissing && selected === 0 && !put(s, `${name}\n`)) return;
  if (binary && selected > 0 && !quietOut) s.errors.push(`grep: ${name}: binary file matches`);
}

/** Fichier trouvé : filtres `--include`/`--exclude` sur son nom. */
function nameIncluded(o: GrepOptions, path: string): boolean {
  const base = baseName(path);
  if (o.exclude.some((g) => globMatch(g, base))) return false;
  if (o.include.length > 0 && !o.include.some((g) => globMatch(g, base))) return false;
  return true;
}

/** Lit un fichier par son chemin absolu (identité du shell) et y cherche ; erreurs de grep. */
function searchFile(s: Search, abs: string, shown: string, showName: boolean): void {
  const { ctx } = s;
  // Entrée cumulée pleine : le fichier n'est pas lu (ni `file_read`).
  if (s.inputTotal >= MAX_INPUT) {
    s.errors.push(INPUT_LIMIT_NOTICE);
    s.done = true;
    return;
  }
  let content: string;
  try {
    content = ctx.host.vfs.read(abs, ctx.session.cred);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    fileError(s, shown, vfsMessage(e.code));
    return;
  }
  ctx.events.emit({ type: "file_read", host: ctx.host.ip, path: abs });
  searchContent(s, shown, content, showName);
}

/**
 * Parcours récursif d'un dossier (`-r` : liens rencontrés ignorés ; `-R` : suivis, boucles signalées) en
 * pré-ordre, noms triés. Un dossier illisible n'est pas listé ; sans droit de traversée, ses entrées ne
 * peuvent pas être examinées (chacune donne « Permission denied »).
 */
function walk(s: Search, abs: string, shown: string, info: NodeInfo, implicit: boolean): void {
  const { ctx, o } = s;
  const vfs = ctx.host.vfs;
  const cred = ctx.session.cred;
  const show = (dirShown: string, name: string, top: boolean) => (top && implicit ? name : joinShown(dirShown, name));
  type Frame = { abs: string; shown: string; names: string[]; i: number; top: boolean; ancestors: number[] };
  const open = (dAbs: string, dShown: string, dInfo: NodeInfo, top: boolean, ancestors: number[]): Frame | null => {
    try {
      return { abs: dAbs, shown: dShown, names: vfs.list(dAbs, cred), i: 0, top, ancestors: [...ancestors, dInfo.ino] };
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      fileError(s, dShown, vfsMessage(e.code));
      return null;
    }
  };
  const first = open(abs, shown, info, true, []);
  const stack: Frame[] = first ? [first] : [];
  while (stack.length > 0 && !s.done) {
    const f = stack[stack.length - 1];
    if (f.i >= f.names.length) {
      stack.pop();
      continue;
    }
    if (!spendWork(ctx)) {
      s.errors.push(workNotice("grep"));
      s.stopped = true;
      s.done = true;
      return;
    }
    const name = f.names[f.i++];
    const childAbs = f.abs === "/" ? `/${name}` : `${f.abs}/${name}`;
    const childShown = show(f.shown, name, f.top);
    let child: NodeInfo;
    try {
      child = vfs.inspect(childAbs, { cred, follow: false });
      if (child.kind === "symlink") {
        if (!o.deref) continue;
        child = vfs.inspect(childAbs, { cred, follow: true });
      }
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      fileError(s, childShown, vfsMessage(e.code));
      continue;
    }
    if (child.kind === "dir") {
      if (o.excludeDir.some((g) => globMatch(g, name))) continue;
      if (f.ancestors.includes(child.ino)) {
        if (!o.silent) s.errors.push(`grep: warning: ${childShown}: recursive directory loop`);
        continue;
      }
      const next = open(childAbs, childShown, child, false, f.ancestors);
      if (next) stack.push(next);
      continue;
    }
    // Les fichiers spéciaux trouvés en parcourant (`/dev/null`…) ne sont pas lus.
    if (child.device || !nameIncluded(o, name)) continue;
    searchFile(s, childAbs, childShown, s.withName !== false);
  }
}

export const grep: Command = {
  name: "grep",
  summary: "Cherche un motif dans des fichiers ou dans une sortie.",
  manual: lines([
    "grep [options] motif [fichier...]",
    "",
    "À quoi ça sert : filtrer les lignes qui contiennent un motif (un mot ou une expression régulière).",
    "Par défaut, le motif est une expression régulière « de base » : . * ^ $ [ ] ont un sens spécial.",
    "",
    "Options courantes :",
    "  -i       ignore la casse (majuscules/minuscules)    Exemple : grep -i erreur app.log",
    "  -v       inverse : garde les lignes SANS le motif    Exemple : grep -v '^#' config.conf",
    "  -n       préfixe chaque ligne par son numéro",
    "  -c       affiche seulement le nombre de lignes trouvées",
    "  -l / -L  affiche seulement les fichiers qui contiennent (ou pas) le motif",
    "  -o       affiche seulement les morceaux trouvés      Exemple : grep -oE '[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+' access.log",
    "  -w / -x  mot entier / ligne entière",
    "  -E       expression étendue (+ ? | ( ) { } sans \\)  Exemple : grep -E 'error|fail' app.log",
    "  -F       motif pris tel quel (aucun caractère spécial)",
    "  -r       cherche dans tout un dossier                Exemple : grep -rn Listen /etc",
    "  --include='*.conf'   avec -r, seulement ces fichiers (--exclude, --exclude-dir pour écarter)",
    "  -A n / -B n / -C n   n lignes de contexte après / avant / autour",
    "  -q       silencieux : seulement le code de retour (pratique dans un if)",
    "  -m n     s'arrête après n lignes trouvées ; -e motif : plusieurs motifs ; -h/-H : sans/avec nom",
    "",
    "Sans fichier, grep lit ce qu'on lui envoie par un pipe.  Exemple : cat notes/todo.txt | grep vis",
    "Code de retour : 0 si une ligne correspond, 1 sinon, 2 en cas d'erreur (fichier illisible…).",
    "Non simulés : les couleurs (--color), les références arrière (\\1), -P, -z.",
  ]),
  run(ctx) {
    const parsed = parseGrep(ctx.argv.slice(1));
    if ("exitCode" in parsed) return parsed;
    const { o, operands } = parsed;
    const errors: string[] = [];
    let patterns = o.patterns;
    if (patterns === null && o.patternFiles.length === 0) {
      const p = operands.shift();
      if (p === undefined) return fail("Usage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.");
      patterns = p.split("\n");
    }
    const all = [...(patterns ?? [])];
    for (const f of o.patternFiles) {
      try {
        const content = f === "-" ? ctx.stdin : readFile(ctx, f).content;
        all.push(...splitLines(content));
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        return fail(`grep: ${f}: ${vfsMessage(e.code)}`);
      }
    }
    let regex: GrepRegex | null = null;
    if (all.length > 0) {
      try {
        regex = compileGrep(all, o);
      } catch (e) {
        if (!(e instanceof RegexError)) throw e;
        return fail(`grep: ${e.message}`);
      }
    }
    if (operands.length > MAX_FILE_ARGS) return tooManyArgs("grep");
    const implicit = operands.length === 0 && o.recursive;
    const files = operands.length > 0 ? operands : o.recursive ? ["."] : ["-"];
    const s: Search = {
      ctx,
      o,
      regex,
      out: new TextOutput(ctx, "grep"),
      errors,
      failed: false,
      found: false,
      done: false,
      costly: false,
      stopped: false,
      printedAny: false,
      inputTotal: 0,
      withName: o.withName ?? (files.length > 1 ? true : o.recursive ? "dirs" : false),
      stdinUsed: false,
    };
    const { host, session } = ctx;
    for (const f of files) {
      if (s.done) break;
      checkBudget(ctx);
      const showName = s.withName === true;
      if (f === "-") {
        searchContent(s, STDIN_NAME, s.stdinUsed ? "" : ctx.stdin, showName);
        s.stdinUsed = true;
        continue;
      }
      const abs = host.vfs.resolve(session.cwd, f, session.home);
      let info: NodeInfo;
      try {
        if (f === "") throw new VfsError("ENOENT", f);
        host.vfs.checkSlash(f, abs, session.cred);
        info = host.vfs.inspect(abs, { cred: session.cred, follow: true });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        fileError(s, f, vfsMessage(e.code));
        continue;
      }
      if (info.kind === "dir") {
        if (!o.recursive) fileError(s, f, "Is a directory");
        else walk(s, abs, f, info, implicit);
        continue;
      }
      if (!nameIncluded(o, f)) continue;
      searchFile(s, abs, f, showName);
    }
    if (s.costly) return { stdout: s.out.text(), stderr: [...errors, ...s.out.notice(), LINE_TOO_COSTLY].join("\n"), exitCode: 2 };
    const failed = s.failed || s.stopped || s.out.stopped;
    const exitCode = failed && !(o.quiet && s.found) ? 2 : s.found ? 0 : 1;
    return { stdout: o.quiet ? "" : s.out.text(), stderr: [...errors, ...s.out.notice()].join("\n"), exitCode };
  },
};
