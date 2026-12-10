import { VfsError, vfsMessage } from "../world/vfs";
import { lines, parentOf } from "./fileutil";
import { fileEvent, unsupportedOption } from "./fs";
import { checkBudget, INPUT_LIMIT_NOTICE, MAX_FILE_ARGS, MAX_INPUT, MAX_OUTPUT, spendWork, tooManyArgs } from "./limits";
import { compileTool, RegexAbort, RegexError, RegexMeter, type GrepRegex, type RegexMatch } from "./regex";
import { chargeText, readInputs, TEXT_BYTES_PER_WORK, TextOutput, textWorkNotice } from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * `sed` de GNU (4.8), usages courants : scripts (`-e`, `;`, retours à la ligne, `#` commentaires), `-n`,
 * `-E`/`-r`, `-i` (sur les fichiers, avec les droits du shell), adresses (`n`, `$`, `/re/`, `\cREc`,
 * `n,m`, `n,/re/`, `/a/,/b/`, `!`), commandes `s` (drapeaux `g`, `i`/`I`, `p`, `N` ; `\1`…`\9`, `&`),
 * `p`, `d`, `q [code]`, `y`, `a`/`i`/`c` (texte d'une ligne). Le reste refuse avec « (CyberLab) commande
 * sed « X » non simulée » ; en particulier, rien n'écrit dans un fichier hors de `-i` (`w`, `s///w`).
 *
 * `-i` comme GNU : le résultat est écrit dans un fichier temporaire du même dossier (droit d'écriture du
 * dossier), qui prend le propriétaire, le groupe (si possible) et les droits de l'original, puis remplace
 * celui-ci (`rename`, règle du bit sticky comprise). Le fichier lu émet `file_read`, le fichier remplacé
 * `file_modified` (même sans changement de contenu : GNU le réécrit, Ruling P7-R7).
 *
 * Bornes : 1 000 commandes par script ; espace de travail de 1 Mio ; chaque commande exécutée dépense le
 * travail de la ligne (une unité pour `STEPS_PER_UNIT`), chaque recherche est comptée sur le texte lu
 * (`RegexMeter`, Ruling P7-R15), et le texte produit par `s` est compté comme une sortie.
 */

/** Commandes d'un script au plus. */
export const MAX_SED_COMMANDS = 1000;
/** Commandes exécutées pour une unité du travail de la ligne. */
const STEPS_PER_UNIT = 32;

const USAGE = "Usage: sed [OPTION]... {script-only-if-no-other-script} [input-file]...";
const NOT_SIMULATED = (c: string) => `(CyberLab) commande sed « ${c} » non simulée`;
const NOT_SIMULATED_COMMANDS = "{}=lnNDPhHgGxbtT:rRwWeFzQvL";
const SPACE_LIMIT = "sed: (CyberLab) espace de travail limité à 1 Mio";

type Addr = { kind: "line"; n: number } | { kind: "last" } | { kind: "re"; re: GrepRegex | null };

type ReplPart = string | number;

interface SedCmd {
  a1?: Addr;
  a2?: Addr;
  negate: boolean;
  /** Plage en cours (`a1,a2`). */
  active: boolean;
  name: string;
  re?: GrepRegex | null;
  repl?: ReplPart[];
  global?: boolean;
  nth?: number;
  print?: boolean;
  map?: Map<string, string>;
  text?: string;
  code?: number;
}

/** Erreur de script : message de GNU (`-e expression #1, char N: …`), code 1. */
class SedError extends Error {}

/** Arrêt de l'exécution : message, code. */
class SedStop extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

interface Options {
  quiet: boolean;
  ere: boolean;
  inPlace: boolean;
  scripts: string[];
}

/** Options de sed (n'importe où avant `--`, comme getopt) ; les opérandes restants. */
function parseOptions(args: string[]): { o: Options; operands: string[] } | CommandResult {
  const o: Options = { quiet: false, ere: false, inPlace: false, scripts: [] };
  const operands: string[] = [];
  const missing = (opt: string) => ({ stdout: "", stderr: `sed: option requires an argument -- '${opt}'\n${USAGE}`, exitCode: 1 });
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      operands.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq === -1 ? a : a.slice(0, eq);
      if (name === "--quiet" || name === "--silent") o.quiet = true;
      else if (name === "--regexp-extended") o.ere = true;
      else if (name === "--expression") {
        const v = eq === -1 ? args[++i] : a.slice(eq + 1);
        if (v === undefined) return { stdout: "", stderr: `sed: option '--expression' requires an argument\n${USAGE}`, exitCode: 1 };
        o.scripts.push(v);
      } else if (name === "--in-place") {
        if (eq !== -1) return suffixRefused();
        o.inPlace = true;
      } else return unsupportedOption("sed", name);
      continue;
    }
    if (!a.startsWith("-") || a === "-") {
      operands.push(a);
      continue;
    }
    for (let j = 1; j < a.length; j++) {
      const c = a[j];
      if (c === "n") o.quiet = true;
      else if (c === "E" || c === "r") o.ere = true;
      else if (c === "i") {
        // `-i.bak` : sauvegarde de l'original (le reste de l'option est le suffixe, comme GNU).
        if (j + 1 < a.length) return suffixRefused();
        o.inPlace = true;
      } else if (c === "e") {
        const v = j + 1 < a.length ? a.slice(j + 1) : args[++i];
        if (v === undefined) return missing("e");
        o.scripts.push(v);
        break;
      } else return unsupportedOption("sed", `-${c}`);
    }
  }
  return { o, operands };
}

const suffixRefused = (): CommandResult => ({
  stdout: "",
  stderr: "sed: (CyberLab) la copie de sauvegarde de -i (-i.bak) n'est pas simulée : utilise -i seul, après un cp si besoin.",
  exitCode: 1,
});

// ———————————————————————————————————————— analyse du script

class ScriptParser {
  private i = 0;
  readonly cmds: SedCmd[] = [];

  constructor(
    private readonly s: string,
    private readonly ere: boolean,
  ) {}

  private fail(message: string, at = this.i): never {
    throw new SedError(`sed: -e expression #1, char ${Math.min(at, this.s.length)}: ${message}`);
  }

  private peek(): string | undefined {
    return this.s[this.i];
  }

  private skipBlanks(): void {
    while (this.i < this.s.length && (this.s[this.i] === " " || this.s[this.i] === "\t")) this.i++;
  }

  private compile(pattern: string, flags: string): GrepRegex | null {
    if (pattern === "") return null;
    try {
      return compileTool(pattern, this.ere ? "E" : "G", flags.includes("I"));
    } catch (e) {
      if (!(e instanceof RegexError)) throw e;
      this.fail(e.message);
    }
  }

  /**
   * Texte jusqu'au délimiteur non protégé `delim` : `\delim` devient `delim` (sauf `keep`), les autres
   * `\x` restent pour la suite de l'analyse.
   */
  private delimited(delim: string, what: string, keepEscapedDelim = false): string {
    let out = "";
    while (this.i < this.s.length) {
      const c = this.s[this.i++];
      if (c === "\\") {
        const d = this.s[this.i++];
        if (d === undefined) break;
        if (d === delim && !keepEscapedDelim) out += delim;
        else if (d === "\n") out += "\n";
        else out += `\\${d}`;
        continue;
      }
      if (c === delim) return out;
      if (c === "\n" && what !== "y") break;
      out += c;
    }
    this.fail(what === "address" ? "unterminated address regex" : `unterminated ${what === "y" ? "`y'" : "`s'"} command`);
  }

  private address(): Addr | null {
    const c = this.peek();
    if (c === undefined) return null;
    if (/\d/.test(c)) {
      const m = /^\d+/.exec(this.s.slice(this.i, this.i + 32))!;
      this.i += m[0].length;
      if (this.peek() === "~") this.fail(NOT_SIMULATED("first~step"));
      const n = Number(m[0]);
      if (n === 0) {
        if (this.s[this.i] === "," && this.s[this.i + 1] === "/") this.fail(NOT_SIMULATED("0,/re/"));
        this.fail("invalid usage of line address 0");
      }
      return { kind: "line", n };
    }
    if (c === "$") {
      this.i++;
      return { kind: "last" };
    }
    if (c === "/" || c === "\\") {
      let delim = "/";
      if (c === "\\") {
        delim = this.s[this.i + 1] ?? "";
        if (delim === "" || delim === "\n" || delim === "\\") this.fail("unexpected `,'");
        this.i += 2;
      } else this.i++;
      const pattern = this.delimited(delim, "address");
      let flags = "";
      while (this.peek() === "I" || this.peek() === "M") {
        if (this.peek() === "M") this.fail(NOT_SIMULATED("/re/M"));
        flags += this.s[this.i++];
      }
      return { kind: "re", re: this.compile(pattern, flags) };
    }
    return null;
  }

  /** Remplacement de `s` : texte, `&` (0), `\1`…`\9` ; `\n`, `\t`, `\&`, `\\`. */
  private replacement(raw: string, groups: number, delim: string): ReplPart[] {
    const parts: ReplPart[] = [];
    let lit = "";
    const flush = () => {
      if (lit !== "") parts.push(lit);
      lit = "";
    };
    for (let k = 0; k < raw.length; k++) {
      const c = raw[k];
      if (c === "&") {
        flush();
        parts.push(0);
        continue;
      }
      if (c !== "\\" || k + 1 >= raw.length) {
        lit += c;
        continue;
      }
      const d = raw[++k];
      if (d === delim) lit += d;
      else if (/[0-9]/.test(d)) {
        const n = Number(d);
        if (n > groups) this.fail(`invalid reference \\${n} on \`s' command's RHS`);
        flush();
        parts.push(n);
      } else if ("LUluE".includes(d)) this.fail(NOT_SIMULATED(`s///\\${d}`));
      else if (d === "n") lit += "\n";
      else if (d === "t") lit += "\t";
      else lit += d;
    }
    flush();
    return parts;
  }

  /** Fin d'une commande : blancs, puis `;`, fin de ligne, `#`, `}` ou fin du script. */
  private end(): void {
    this.skipBlanks();
    const c = this.peek();
    if (c === undefined || c === ";" || c === "\n" || c === "#") {
      if (c === ";" || c === "\n") this.i++;
      return;
    }
    if (c === "}") this.fail(NOT_SIMULATED("}"));
    this.fail("extra characters after command", this.i + 1);
  }

  /** Texte de `a`, `i`, `c` : jusqu'à la fin de la ligne (`\` final : la ligne continue). */
  private text(): string {
    this.skipBlanks();
    // `a\` : le texte commence juste après (ligne suivante, ou même ligne avec ses blancs de tête, GNU).
    if (this.s[this.i] === "\\") {
      this.i++;
      if (this.s[this.i] === "\n") this.i++;
    }
    let out = "";
    while (this.i < this.s.length) {
      const c = this.s[this.i++];
      if (c === "\n") break;
      if (c === "\\") {
        const d = this.s[this.i++];
        if (d === undefined) break;
        out += d === "t" ? "\t" : d;
        continue;
      }
      out += c;
    }
    if (out === "") this.fail(`expected \\ after \`a', \`c' or \`i'`);
    return `${out}\n`;
  }

  parse(): SedCmd[] {
    const s = this.s;
    while (this.i < s.length) {
      const c = s[this.i];
      if (c === " " || c === "\t" || c === ";" || c === "\n") {
        this.i++;
        continue;
      }
      if (c === "#") {
        while (this.i < s.length && s[this.i] !== "\n") this.i++;
        continue;
      }
      if (this.cmds.length >= MAX_SED_COMMANDS) throw new SedError(`sed: (CyberLab) script limité à ${MAX_SED_COMMANDS} commandes`);
      const cmd: SedCmd = { negate: false, active: false, name: "" };
      const a1 = this.address();
      if (a1) {
        cmd.a1 = a1;
        this.skipBlanks();
        if (this.peek() === ",") {
          this.i++;
          this.skipBlanks();
          const n = this.peek();
          if (n === "+" || n === "~") this.fail(NOT_SIMULATED(`addr,${n}N`));
          const a2 = this.address();
          if (!a2) this.fail("unexpected `,'");
          cmd.a2 = a2.kind === "line" && a2.n === 0 ? this.fail("invalid usage of line address 0") : a2;
        }
      }
      this.skipBlanks();
      while (this.peek() === "!") {
        cmd.negate = true;
        this.i++;
        this.skipBlanks();
      }
      const name = s[this.i++];
      if (name === undefined || name === "\n" || name === ";") this.fail("missing command");
      cmd.name = name;
      if (NOT_SIMULATED_COMMANDS.includes(name)) this.fail(NOT_SIMULATED(name), this.i);
      switch (name) {
        case "p":
        case "d":
          this.end();
          break;
        case "q": {
          if (cmd.a2) this.fail("command only uses one address", this.i);
          this.skipBlanks();
          const m = /^\d+/.exec(s.slice(this.i, this.i + 16));
          if (m) {
            cmd.code = Number(m[0]) & 0xff;
            this.i += m[0].length;
          }
          this.end();
          break;
        }
        case "a":
        case "i":
        case "c":
          cmd.text = this.text();
          break;
        case "y": {
          const delim = s[this.i++];
          if (delim === undefined || delim === "\n" || delim === "\\") this.fail("unterminated `y' command");
          const unescape = (t: string) => t.replace(/\\([\s\S])/g, (_, d: string) => (d === "n" ? "\n" : d === "t" ? "\t" : d));
          const src = [...unescape(this.delimited(delim, "y"))];
          const dst = [...unescape(this.delimited(delim, "y"))];
          if (src.length !== dst.length) this.fail("strings for `y' command are different lengths");
          cmd.map = new Map(src.map((ch, k) => [ch, dst[k]]));
          this.end();
          break;
        }
        case "s": {
          const delim = s[this.i++];
          if (delim === undefined || delim === "\n" || delim === "\\") this.fail("unterminated `s' command");
          const pattern = this.delimited(delim, "s");
          const raw = this.delimited(delim, "s", true);
          cmd.global = false;
          cmd.print = false;
          let flags = "";
          for (;;) {
            const f = this.peek();
            if (f === "g") cmd.global = true;
            else if (f === "p") cmd.print = true;
            else if (f === "i" || f === "I") flags += "I";
            else if (f !== undefined && /\d/.test(f)) {
              const m = /^\d+/.exec(s.slice(this.i, this.i + 16))!;
              const n = Number(m[0]);
              if (n === 0) this.fail("number option to `s' command may not be zero", this.i + 1);
              cmd.nth = n;
              this.i += m[0].length;
              continue;
            } else if (f === "w" || f === "W") this.fail(NOT_SIMULATED("s///w"), this.i + 1);
            else if (f === "e" || f === "m" || f === "M") this.fail(NOT_SIMULATED(`s///${f}`), this.i + 1);
            else break;
            this.i++;
          }
          cmd.re = this.compile(pattern, flags);
          // `\delim` reste protégé jusqu'ici : il devient le délimiteur lui-même dans le remplacement.
          const groups = cmd.re ? cmd.re.re.groupCount() : 9;
          cmd.repl = this.replacement(raw, groups, delim);
          this.end();
          break;
        }
        default:
          this.fail(`unknown command: \`${name}'`, this.i);
      }
      this.cmds.push(cmd);
    }
    return this.cmds;
  }
}

// ———————————————————————————————————————— exécution

interface Line {
  text: string;
  /** La ligne finissait par `\n` (seule la dernière d'une entrée peut ne pas). */
  nl: boolean;
}

/** Lignes d'un texte, avec leur fin de ligne. */
function toLines(content: string): Line[] {
  if (content === "") return [];
  const parts = content.split("\n");
  const last = parts.pop()!;
  const out: Line[] = parts.map((text) => ({ text, nl: true }));
  if (last !== "") out.push({ text: last, nl: false });
  return out;
}

/** Sortie de sed : comme GNU, une fin de ligne manquante est ajoutée si une autre sortie suit. */
class SedOut {
  private missing = false;
  constructor(
    readonly sink: { add(s: string): boolean },
  ) {}

  /** Faux quand la sortie est pleine ou le travail épuisé. */
  write(text: string, newline: boolean): boolean {
    const prefix = this.missing ? "\n" : "";
    this.missing = !newline;
    return this.sink.add(prefix + text + (newline ? "\n" : ""));
  }
}

/** Texte accumulé (sortie de `-i`) borné à la taille d'un fichier ; le travail est compté comme une sortie. */
class FileSink {
  private chunks: string[] = [];
  length = 0;
  constructor(private readonly out: TextOutput) {}
  add(s: string): boolean {
    if (this.length + s.length > MAX_OUTPUT) throw new SedStop(`sed: (CyberLab) fichier produit limité à 1 Mio`, 4);
    this.chunks.push(s);
    this.length += s.length;
    // Même compte du travail qu'une sortie (le texte n'est pas affiché).
    return this.out.charge(s.length);
  }
  text(): string {
    return this.chunks.join("");
  }
}

class Runner {
  lineNo = 0;
  lastRegex: GrepRegex | null = null;
  quit: number | null = null;
  private steps = 0;
  private produced = 0;
  private producedCharged = 0;
  readonly meter: RegexMeter;

  constructor(
    private readonly ctx: CommandContext,
    private readonly cmds: SedCmd[],
    private readonly quiet: boolean,
  ) {
    this.meter = new RegexMeter(ctx, textWorkNotice("sed"));
  }

  private tick(): void {
    this.steps++;
    if (this.steps % STEPS_PER_UNIT !== 0) return;
    checkBudget(this.ctx);
    if (!spendWork(this.ctx, 1)) throw new SedStop(textWorkNotice("sed"), 1);
  }

  /** Texte produit par `s` ou `y` : compté comme une sortie. */
  private produce(n: number): void {
    // Un gros morceau (longue ligne) : le budget de temps est consulté aussitôt.
    if (n >= 16384) checkBudget(this.ctx);
    this.produced += n;
    const units = Math.floor(this.produced / TEXT_BYTES_PER_WORK) - this.producedCharged;
    if (units > 0) {
      this.producedCharged += units;
      if (!spendWork(this.ctx, units)) throw new SedStop(textWorkNotice("sed"), 1);
    }
  }

  private regex(re: GrepRegex | null): GrepRegex {
    const r = re ?? this.lastRegex;
    if (!r) throw new SedStop("sed: no previous regular expression", 1);
    this.lastRegex = r;
    return r;
  }

  private matchOne(a: Addr, ps: string, last: boolean): boolean {
    if (a.kind === "line") return this.lineNo === a.n;
    if (a.kind === "last") return last;
    return this.meter.first(this.regex(a.re), ps) !== null;
  }

  private selected(cmd: SedCmd, ps: string, last: boolean): boolean {
    if (!cmd.a1) return !cmd.negate;
    let hit: boolean;
    if (!cmd.a2) hit = this.matchOne(cmd.a1, ps, last);
    else if (cmd.active) {
      const a2 = cmd.a2;
      if (a2.kind === "line") cmd.active = this.lineNo < a2.n;
      else if (a2.kind === "last") cmd.active = !last;
      else cmd.active = this.meter.first(this.regex(a2.re), ps) === null;
      hit = true;
    } else if (this.matchOne(cmd.a1, ps, last)) {
      const a2 = cmd.a2;
      // Une fin numérique déjà atteinte : une seule ligne (comme GNU).
      cmd.active = a2.kind === "line" ? a2.n > this.lineNo : a2.kind === "last" ? !last : true;
      hit = true;
    } else hit = false;
    return hit !== cmd.negate;
  }

  private substitute(cmd: SedCmd, ps: string): string | null {
    const regex = this.regex(cmd.re ?? null);
    const find = this.meter.scanner(regex, ps);
    const wantGroups = cmd.repl!.some((p) => typeof p === "number" && p > 0);
    const nth = cmd.nth ?? 1;
    let out = "";
    let copyFrom = 0;
    let count = 0;
    let pos = 0;
    let prevEnd = -1;
    let replaced = false;
    while (pos <= ps.length) {
      const m: RegexMatch | null = find(pos, wantGroups);
      if (!m) break;
      if (m.start === m.end && m.start === prevEnd) {
        // Correspondance vide juste après la précédente : ignorée (GNU).
        pos = m.start + 1;
        continue;
      }
      count++;
      if (count >= nth) {
        // Taille du morceau calculée avant de le construire : un remplacement qui amplifie est refusé.
        let size = m.start - copyFrom;
        for (const part of cmd.repl!) size += typeof part === "number" ? (m.groups[part]?.length ?? 0) : part.length;
        if (out.length + size > MAX_OUTPUT) throw new SedStop(SPACE_LIMIT, 1);
        this.produce(size);
        out += ps.slice(copyFrom, m.start);
        for (const part of cmd.repl!) out += typeof part === "number" ? (m.groups[part] ?? "") : part;
        copyFrom = m.end;
        replaced = true;
        if (!cmd.global) break;
      }
      prevEnd = m.end;
      pos = m.end > m.start ? m.end : m.end + 1;
    }
    if (!replaced) return null;
    const rest = ps.slice(copyFrom);
    this.produce(rest.length);
    if (out.length + rest.length > MAX_OUTPUT) throw new SedStop(SPACE_LIMIT, 1);
    return out + rest;
  }

  /**
   * Un cycle : la ligne passe par les commandes ; `out` reçoit ce qui est affiché. Faux quand la sortie
   * est pleine (arrêt).
   */
  cycle(line: Line, last: boolean, out: SedOut): boolean {
    this.lineNo++;
    this.tick();
    let ps = line.text;
    const appended: string[] = [];
    let deleted = false;
    for (const cmd of this.cmds) {
      this.tick();
      if (!this.selected(cmd, ps, last)) continue;
      switch (cmd.name) {
        case "p":
          if (!out.write(ps, line.nl)) return false;
          break;
        case "d":
          deleted = true;
          break;
        case "q":
          this.quit = cmd.code ?? 0;
          break;
        case "y": {
          let t = "";
          for (const ch of ps) t += cmd.map!.get(ch) ?? ch;
          this.produce(t.length);
          ps = t;
          break;
        }
        case "a":
          appended.push(cmd.text!);
          break;
        case "i":
          if (!out.write(cmd.text!.slice(0, -1), true)) return false;
          break;
        case "c":
          // Dans une plage (sans `!`), le texte remplace toute la plage : écrit à sa fin.
          if (!cmd.a2 || cmd.negate || !cmd.active) {
            if (!out.write(cmd.text!.slice(0, -1), true)) return false;
          }
          deleted = true;
          break;
        case "s": {
          const r = this.substitute(cmd, ps);
          if (r !== null) {
            ps = r;
            if (cmd.print && !out.write(ps, line.nl)) return false;
          }
          break;
        }
      }
      if (deleted || this.quit !== null) break;
    }
    if (!deleted && !this.quiet && !out.write(ps, line.nl)) return false;
    for (const t of appended) if (!out.write(t.slice(0, -1), true)) return false;
    return true;
  }

  /** Nouvelle entrée séparée (`-i`) : numéros de ligne et plages repartent de zéro. */
  resetStream(): void {
    this.lineNo = 0;
    for (const c of this.cmds) c.active = false;
  }
}

// ———————————————————————————————————————— -i

/** Noms essayés pour le fichier temporaire de `-i` avant d'abandonner (comme mkstemp, sans écraser). */
export const TEMP_ATTEMPTS = 8;

/** Nom du fichier temporaire de `-i` (`sedXXXXXX` de mkstemp), déterministe. */
export function tempName(seed: string, attempt: number): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let h = 2166136261 ^ attempt;
  for (let k = 0; k < seed.length; k++) h = Math.imul(h ^ seed.charCodeAt(k), 16777619);
  let name = "sed";
  for (let k = 0; k < 6; k++) {
    h = Math.imul(h ^ (h >>> 13), 2246822507) >>> 0;
    name += alphabet[h % alphabet.length];
  }
  return name;
}

/** Dossier d'un nom tel qu'écrit (`f` → `.`, `a/b` → `a`, `/f` → `/`). */
function shownDir(name: string): string {
  const k = name.replace(/\/+$/, "").lastIndexOf("/");
  if (k === -1) return ".";
  return name.slice(0, k) || "/";
}

interface Temp {
  abs: string;
  shown: string;
}

/**
 * Crée le fichier temporaire de `-i` dans le dossier de `abs` (vide, 0600, à l'identité du shell), sans
 * jamais écraser un nœud existant ; lève `SedStop` comme sed (`couldn't open temporary file`).
 */
function openTemp(ctx: CommandContext, name: string, abs: string, seed: string): Temp {
  const { vfs } = ctx.host;
  const cred = ctx.session.cred;
  const dirAbs = parentOf(abs);
  let last: Temp | null = null;
  for (let attempt = 0; attempt < TEMP_ATTEMPTS; attempt++) {
    const t = tempName(seed, attempt);
    const tmp = { abs: dirAbs === "/" ? `/${t}` : `${dirAbs}/${t}`, shown: `${shownDir(name)}/${t}`.replace(/^\/\//, "/") };
    last = tmp;
    if (vfs.lstat(tmp.abs) !== null) continue;
    try {
      vfs.write(tmp.abs, "", { cred, mode: 0o600 });
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      throw new SedStop(`sed: couldn't open temporary file ${tmp.shown}: ${vfsMessage(e.code)}`, 4);
    }
    return tmp;
  }
  throw new SedStop(`sed: couldn't open temporary file ${last!.shown}: ${vfsMessage("EEXIST")}`, 4);
}

/** Retire le fichier temporaire (créé par sed : son propriétaire peut toujours le retirer). */
function dropTemp(ctx: CommandContext, tmp: Temp): void {
  try {
    ctx.host.vfs.remove(tmp.abs, ctx.session.cred);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
  }
}

/**
 * Remplace le fichier `abs` par `content` comme `sed -i` : contenu écrit dans le temporaire, propriétaire
 * et groupe de l'original si possible (sinon le groupe seul), ses droits, puis `rename` ; lève `SedStop`.
 */
function commitTemp(ctx: CommandContext, abs: string, tmp: Temp, content: string): void {
  const { vfs } = ctx.host;
  const cred = ctx.session.cred;
  const info = vfs.inspect(abs, { cred, follow: true });
  try {
    vfs.write(tmp.abs, content, { cred });
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    dropTemp(ctx, tmp);
    throw new SedStop(`sed: couldn't write ${content.length} items to ${tmp.shown}: ${vfsMessage(e.code)}`, 4);
  }
  try {
    vfs.chown(tmp.abs, info.owner, info.group, cred);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    try {
      vfs.chown(tmp.abs, null, info.group, cred);
    } catch (e2) {
      if (!(e2 instanceof VfsError)) throw e2;
    }
  }
  try {
    vfs.chmod(tmp.abs, info.mode, cred);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
  }
  try {
    vfs.rename(tmp.abs, abs, cred);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    dropTemp(ctx, tmp);
    throw new SedStop(`sed: cannot rename ${tmp.shown}: ${vfsMessage(e.code)}`, 4);
  }
  fileEvent(ctx, "file_modified", abs);
}

// ———————————————————————————————————————— commande

function runSed(ctx: CommandContext): CommandResult {
  const parsed = parseOptions(ctx.argv.slice(1));
  if ("exitCode" in parsed) return parsed;
  const { o, operands } = parsed;
  if (o.scripts.length === 0) {
    const script = operands.shift();
    if (script === undefined) return { stdout: "", stderr: USAGE, exitCode: 1 };
    o.scripts.push(script);
  }
  const script = o.scripts.join("\n");
  // `#n` en première ligne : comme -n.
  if (/^#n(\n|$)/.test(script)) o.quiet = true;
  let cmds: SedCmd[];
  try {
    cmds = new ScriptParser(script, o.ere).parse();
  } catch (e) {
    if (!(e instanceof SedError)) throw e;
    return { stdout: "", stderr: e.message, exitCode: 1 };
  }
  if (operands.length > MAX_FILE_ARGS) return tooManyArgs("sed");
  const out = new TextOutput(ctx, "sed");
  const runner = new Runner(ctx, cmds, o.quiet);
  const errors: string[] = [];
  let status = 0;
  const stop = (e: unknown): boolean => {
    if (e instanceof SedStop) {
      errors.push(e.message);
      status = e.code;
      return true;
    }
    if (e instanceof RegexAbort) {
      errors.push(e.stopped ? e.message : `sed: ${e.message}`);
      status = 1;
      return true;
    }
    return false;
  };

  if (o.inPlace) {
    if (operands.length === 0) return { stdout: "", stderr: "sed: no input files", exitCode: 1 };
    let total = 0;
    for (const name of operands) {
      if (runner.quit !== null) break;
      checkBudget(ctx);
      if (total >= MAX_INPUT) {
        errors.push(INPUT_LIMIT_NOTICE);
        break;
      }
      let content: string;
      let abs: string;
      const { vfs } = ctx.host;
      const cred = ctx.session.cred;
      try {
        abs = vfs.resolve(ctx.session.cwd, name, ctx.session.home);
        const info = name === "-" ? null : vfs.stat(abs, cred);
        if (name === "-" || info?.device || info?.kind === "dir") {
          errors.push(`sed: couldn't edit ${name}: not a regular file`);
          status = 4;
          continue;
        }
        if (name === "") throw new VfsError("ENOENT", name);
        vfs.checkSlash(name, abs, cred);
        // Lu sans événement : `file_read` n'est émis qu'une fois le fichier temporaire créé (comme GNU,
        // qui s'arrête avant de traiter le fichier s'il ne peut pas le créer).
        content = vfs.read(abs, cred);
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        errors.push(`sed: can't read ${name}: ${vfsMessage(e.code)}`);
        if (status === 0) status = 2;
        continue;
      }
      let tmp: Temp;
      try {
        tmp = openTemp(ctx, name, abs, `${abs}:${content.length}`);
      } catch (e) {
        if (!stop(e)) throw e;
        break;
      }
      ctx.events.emit({ type: "file_read", host: ctx.host.ip, path: abs });
      if (!chargeText(ctx, content.length)) {
        dropTemp(ctx, tmp);
        errors.push(textWorkNotice("sed"));
        status = 1;
        break;
      }
      total += content.length;
      const sink = new FileSink(out);
      const sedOut = new SedOut(sink);
      runner.resetStream();
      const ls = toLines(content);
      let ok = true;
      try {
        for (let k = 0; k < ls.length && runner.quit === null; k++) {
          if (!runner.cycle(ls[k], k === ls.length - 1, sedOut)) {
            ok = false;
            break;
          }
        }
        if (ok) commitTemp(ctx, abs, tmp, sink.text());
        else dropTemp(ctx, tmp);
      } catch (e) {
        // Arrêt (borne, budget de rejeu…) : le temporaire ne reste jamais (après un rename, il n'existe plus).
        dropTemp(ctx, tmp);
        if (!stop(e)) throw e;
        break;
      }
      if (!ok) {
        // Travail épuisé (`out.notice()` le dit) : le fichier n'est pas remplacé.
        status = 1;
        break;
      }
    }
    if (runner.quit !== null && status === 0) status = runner.quit;
    return { stdout: "", stderr: [...errors, ...out.notice()].join("\n"), exitCode: status };
  }

  const read = readInputs("sed", ctx, operands, {
    error: (name, e) => (e.code === "EISDIR" ? `sed: read error on ${name}: Is a directory` : `sed: can't read ${name}: ${vfsMessage(e.code)}`),
  });
  if ("exitCode" in read) return read;
  errors.push(...read.errors);
  if (read.stopped) return { stdout: "", stderr: errors.join("\n"), exitCode: 1 };
  if (read.failed) status = 2;
  const all: Line[] = [];
  for (const input of read.inputs) for (const l of toLines(input.content)) all.push(l);
  const sedOut = new SedOut(out);
  try {
    for (let k = 0; k < all.length && runner.quit === null; k++) {
      if (!runner.cycle(all[k], k === all.length - 1, sedOut)) break;
    }
  } catch (e) {
    if (!stop(e)) throw e;
  }
  if (runner.quit !== null && status === 0) status = runner.quit;
  if (out.stopped) status = 1;
  return { stdout: out.text(), stderr: [...errors, ...out.notice()].join("\n"), exitCode: status };
}

const sed: Command = {
  name: "sed",
  summary: "Modifie un texte ligne par ligne (remplacer, supprimer, extraire des lignes).",
  manual: lines([
    "sed [options] 'script' [fichier...]",
    "",
    "À quoi ça sert : transformer un texte au passage, ligne par ligne : remplacer un mot, supprimer des",
    "lignes, n'afficher que certaines lignes. Sans fichier, sed lit ce qu'on lui envoie par un pipe.",
    "",
    "Commandes :",
    "  s/motif/remplacement/drapeaux   remplace (g : partout sur la ligne, i : sans la casse,",
    "                                   p : affiche la ligne modifiée, 2 : seulement la 2e occurrence)",
    "                                   & = le texte trouvé ; \\1 \\2 = les groupes \\( \\)",
    "  p   affiche la ligne        d   supprime la ligne       q   s'arrête",
    "  y/abc/xyz/   remplace caractère par caractère",
    "  a texte / i texte / c texte    ajoute après / insère avant / remplace la ligne",
    "",
    "Adresses (devant la commande) : 3 (ligne 3), $ (dernière), /motif/, 2,5 (plage), 3,/fin/ ;",
    "! inverse : '/^#/!p' affiche les lignes qui ne commencent pas par #.",
    "",
    "Options :",
    "  -n       n'affiche que ce que demande p      Exemple : sed -n '/ERROR/p' app.log",
    "  -E       expressions étendues (+ ? | ( ) sans \\)",
    "  -e       ajoute un morceau de script          Exemple : sed -e 's/a/b/' -e '/^$/d' f",
    "  -i       modifie le fichier lui-même (il faut le droit d'écrire dans son dossier)",
    "           Exemple : sed -i 's/PermitRootLogin yes/PermitRootLogin no/' sshd_config",
    "",
    "Exemples :",
    "  sed 's/http/https/g' liens.txt            remplace partout",
    "  sed -n '2,4p' fichier                     affiche les lignes 2 à 4",
    "  sed 's/\\(user\\)=\\(.*\\)/\\2@\\1/' f           échange deux morceaux",
    "",
    "Non simulés : { }, n, N, h, G, x, b, t, w (écrire un fichier), -i.bak, \\U \\L, les références",
    "arrière dans le motif (\\1 à gauche).",
  ]),
  run: runSed,
};

export const sedCommands: Command[] = [sed];
