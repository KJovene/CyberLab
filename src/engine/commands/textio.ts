import { VfsError, vfsMessage } from "../world/vfs";
import { checkBudget, INPUT_LIMIT_NOTICE, MAX_FILE_ARGS, MAX_INPUT, MAX_OUTPUT, spendWork, tooManyArgs } from "./limits";
import { q } from "./fs";
import type { CommandContext, CommandResult } from "./types";

/**
 * Entrées des commandes de texte (`text.ts`, `grep.ts`, `textutils.ts`, `diff.ts`, `sums.ts`) : fichiers
 * lus avec l'identité du shell (`session.cred`, messages des outils GNU, `file_read` pour chaque fichier
 * lu), `-` pour l'entrée standard, entrée cumulée bornée à `MAX_INPUT`.
 *
 * Travail de la ligne : chaque entrée (fichier ou entrée standard) dépense une unité, plus une par
 * `TEXT_BYTES_PER_WORK` caractères lus ; la sortie dépense autant par caractère écrit (`TextOutput`,
 * Ruling P7-R12). Lire et écrire 1 Mio coûte 8 192 unités sur les 100 000 d'une ligne : une boucle
 * `for` qui relit sans fin un gros fichier, ou une commande qui amplifie sa sortie, s'arrête au bout de
 * quelques dizaines de passages, en jeu comme au rejeu.
 */

/** Caractères de texte lus ou écrits pour une unité du travail de la ligne. */
export const TEXT_BYTES_PER_WORK = 256;

/**
 * Sortie d'une commande de texte (Ruling P7-R12) : chaque ajout dépense le travail de la ligne selon sa
 * taille, et la sortie s'arrête juste après `MAX_OUTPUT` (le shell la tronque avec sa note). Aucune
 * commande ne construit de sortie sans borne : elle ajoute des morceaux eux-mêmes bornés (une ligne, un
 * champ, un séparateur) et s'arrête dès que `add` renvoie faux.
 */
export class TextOutput {
  private chunks: string[] = [];
  length = 0;
  /** Sortie pleine (au-delà de `MAX_OUTPUT`, le shell tronque). */
  full = false;
  /** Travail de la ligne épuisé : `notice()` donne le message. */
  stopped = false;
  private charged = 0;
  /** Caractères comptés sans être gardés (`charge`). */
  private elsewhere = 0;

  constructor(
    private readonly ctx: Pick<CommandContext, "session" | "host">,
    private readonly tool: string,
  ) {}

  /** Ajoute `s` ; faux quand la commande doit s'arrêter (sortie pleine ou travail épuisé). */
  add(s: string): boolean {
    if (this.full || this.stopped) return false;
    if (s === "") return true;
    if (this.length + s.length > MAX_OUTPUT) {
      s = s.slice(0, MAX_OUTPUT + 1 - this.length);
      this.full = true;
    }
    this.chunks.push(s);
    this.length += s.length;
    const units = Math.floor((this.length + this.elsewhere) / TEXT_BYTES_PER_WORK) - this.charged;
    if (units > 0) {
      this.charged += units;
      if (!spendWork(this.ctx, units)) this.stopped = true;
    }
    return !this.full && !this.stopped;
  }

  /**
   * Compte `n` caractères écrits ailleurs qu'à l'écran (fichier de `sed -i`) : même travail qu'une
   * sortie, sans la borne de `MAX_OUTPUT`. Faux quand le travail est épuisé.
   */
  charge(n: number): boolean {
    if (this.stopped) return false;
    this.elsewhere += n;
    const units = Math.floor((this.length + this.elsewhere) / TEXT_BYTES_PER_WORK) - this.charged;
    if (units > 0) {
      this.charged += units;
      if (!spendWork(this.ctx, units)) this.stopped = true;
    }
    return !this.stopped;
  }

  get done(): boolean {
    return this.full || this.stopped;
  }

  text(): string {
    if (this.chunks.length > 1) this.chunks = [this.chunks.join("")];
    return this.chunks[0] ?? "";
  }

  /** Message du travail épuisé, s'il l'est. */
  notice(): string[] {
    return this.stopped ? [textWorkNotice(this.tool)] : [];
  }

  /** Résultat : sortie, messages (`errors` puis l'arrêt éventuel), code (1 si erreur ou arrêt). */
  result(errors: string[], exitCode?: number): CommandResult {
    const all = [...errors, ...this.notice()];
    return textResult(this.text(), all, exitCode ?? (this.stopped ? 1 : undefined));
  }
}

/** Dépense le travail de `chars` caractères traités ; faux quand le travail de la ligne est épuisé. */
export function chargeText(ctx: Pick<CommandContext, "session" | "host">, chars: number): boolean {
  return spendWork(ctx, 1 + Math.floor(chars / TEXT_BYTES_PER_WORK));
}

/** Message d'une commande de texte arrêtée faute de travail restant sur la ligne. */
export function textWorkNotice(tool: string): string {
  return `${tool}: (CyberLab) arrêt : trop de texte traité sur cette ligne (boucle ou tube trop gros).`;
}

/** Une entrée lue : `stdin` pour l'entrée standard (`-` ou aucun fichier). */
export interface TextInput {
  /** Nom tel qu'écrit (`-` pour l'entrée standard). */
  name: string;
  content: string;
  stdin: boolean;
  /** Chemin absolu d'un fichier. */
  abs?: string;
}

export interface ReadOptions {
  /** Message de l'outil pour un fichier illisible (défaut : `outil: nom: raison`). */
  error?: (name: string, e: VfsError) => string;
  /** Arrêt à la première erreur (`sort`, `uniq`, `paste`, `comm`, `diff`). */
  fatal?: boolean;
}

export interface ReadResult {
  inputs: TextInput[];
  /** Messages (erreurs de lecture, borne d'entrée, travail épuisé). */
  errors: string[];
  /** Un fichier n'a pas pu être lu, ou le travail est épuisé (la borne d'entrée n'est pas un échec). */
  failed: boolean;
  /** Travail de la ligne épuisé (`textWorkNotice` déjà dans `errors`). */
  stopped: boolean;
}

/** Message par défaut d'un outil GNU : `outil: nom: raison`. */
export const defaultError = (tool: string) => (name: string, e: VfsError) => `${tool}: ${name}: ${vfsMessage(e.code)}`;

/** Lit un fichier avec l'identité du shell (`/` final vérifié) et émet `file_read`. */
export function readFile(ctx: CommandContext, name: string): { content: string; abs: string } {
  const { host, session, events } = ctx;
  const abs = host.vfs.resolve(session.cwd, name, session.home);
  if (name === "") throw new VfsError("ENOENT", name);
  host.vfs.checkSlash(name, abs, session.cred);
  const content = host.vfs.read(abs, session.cred);
  events.emit({ type: "file_read", host: host.ip, path: abs });
  return { content, abs };
}

/**
 * Lit les fichiers donnés (l'entrée standard si aucun, ou pour `-`) avec l'identité du shell. Une
 * erreur de lecture donne le message de l'outil ; la lecture continue sauf `fatal`. Trop de fichiers :
 * le résultat de bash (`Argument list too long`, code 126), que la commande renvoie tel quel.
 */
export function readInputs(tool: string, ctx: CommandContext, files: string[], opts: ReadOptions = {}): ReadResult | CommandResult {
  if (files.length > MAX_FILE_ARGS) return tooManyArgs(tool);
  const error = opts.error ?? defaultError(tool);
  const out: ReadResult = { inputs: [], errors: [], failed: false, stopped: false };
  const names = files.length === 0 ? ["-"] : files;
  let stdinUsed = false;
  let total = 0;
  for (const name of names) {
    checkBudget(ctx);
    if (total >= MAX_INPUT) {
      out.errors.push(INPUT_LIMIT_NOTICE);
      break;
    }
    let input: TextInput;
    if (name === "-") {
      // Une deuxième lecture de l'entrée standard la trouve vide (déjà consommée).
      input = { name, content: stdinUsed ? "" : ctx.stdin, stdin: true };
      stdinUsed = true;
    } else {
      try {
        const { content, abs } = readFile(ctx, name);
        input = { name, content, stdin: false, abs };
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        out.errors.push(error(name, e));
        out.failed = true;
        if (opts.fatal) return out;
        continue;
      }
    }
    if (!chargeText(ctx, input.content.length)) {
      out.errors.push(textWorkNotice(tool));
      out.failed = true;
      out.stopped = true;
      return out;
    }
    total += input.content.length;
    out.inputs.push(input);
  }
  return out;
}

/** Lignes d'un texte, sans la fin de ligne finale (`a\nb\n` → `a`, `b` ; `` → aucune). */
export function splitLines(content: string): string[] {
  if (content === "") return [];
  const parts = content.split("\n");
  if (parts[parts.length - 1] === "") parts.pop();
  return parts;
}

/** Lignes qui ne finissent pas toutes par `\n` : GNU ajoute la fin de ligne manquante en sortie. */
export const joinLines = (ls: string[]): string => (ls.length === 0 ? "" : `${ls.join("\n")}\n`);

/**
 * Résultat d'une commande de texte : messages joints ; code donné, sinon 1 s'il y a une erreur (la borne
 * d'entrée `INPUT_LIMIT_NOTICE` n'en est pas une, comme pour `cat`).
 */
export function textResult(stdout: string, errors: string[], exitCode?: number): CommandResult {
  return { stdout, stderr: errors.join("\n"), exitCode: exitCode ?? (errors.some((e) => e !== INPUT_LIMIT_NOTICE) ? 1 : 0) };
}

/** Sortie déjà assez longue : le shell la tronquera à `MAX_OUTPUT` (inutile de produire la suite). */
export const outputFull = (s: string) => s.length > MAX_OUTPUT;

/** `outil: missing operand` suivi de l'invitation de GNU. */
export function usageError(tool: string, message: string, exitCode = 1): CommandResult {
  return { stdout: "", stderr: `${tool}: ${message}\nTry '${tool} --help' for more information.`, exitCode };
}

/** `outil: extra operand 'x'` suivi de l'invitation de GNU. */
export const extraOperand = (tool: string, op: string) => usageError(tool, `extra operand ${q(op)}`);

/** Octets UTF-8 d'un texte (les outils d'octets : `xxd`, `strings`, `head -c`, `cut -b`). */
export const toBytes = (s: string): Uint8Array => new TextEncoder().encode(s);
/** Texte d'octets UTF-8 (un caractère coupé devient U+FFFD, comme l'affiche un terminal). */
export const fromBytes = (b: Uint8Array): string => new TextDecoder("utf-8", { fatal: false }).decode(b);

/**
 * Nombre entier d'une option (`-n 5`, `-c 1K`) : chiffres avec un suffixe de GNU facultatif (`b` = 512,
 * `K`/`k`/`KiB` = 1024, `kB` = 1000, `M`, `MB`, `G`, `GB`) ; `null` s'il est invalide.
 */
export function parseCount(s: string): number | null {
  const m = /^(\d+)(b|[kKMG]i?B?|kB|MB|GB)?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? "";
  const mult: Record<string, number> = { "": 1, b: 512, K: 1024, k: 1024, KiB: 1024, kB: 1000, KB: 1000, M: 1024 ** 2, MiB: 1024 ** 2, MB: 1e6, G: 1024 ** 3, GiB: 1024 ** 3, GB: 1e9 };
  const f = mult[unit];
  if (f === undefined) return null;
  const v = n * f;
  return Number.isSafeInteger(v) ? v : Number.MAX_SAFE_INTEGER;
}

/**
 * Séquences d'échappement de `printf`/`tr`/`paste -d` : `\n`, `\t`, `\\`, `\0NN`/`\NNN` (octal), `\a`,
 * `\b`, `\f`, `\r`, `\v`.
 */
export function unescapeC(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== "\\" || i === s.length - 1) {
      out += c;
      continue;
    }
    const d = s[++i];
    const simple: Record<string, string> = { n: "\n", t: "\t", "\\": "\\", a: "\x07", b: "\b", f: "\f", r: "\r", v: "\v" };
    if (simple[d] !== undefined) out += simple[d];
    else if (/[0-7]/.test(d)) {
      let digits = d;
      while (digits.length < 3 && /[0-7]/.test(s[i + 1] ?? "")) digits += s[++i];
      out += String.fromCharCode(parseInt(digits, 8));
    } else out += d;
  }
  return out;
}
