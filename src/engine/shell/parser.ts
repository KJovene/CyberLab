import { isName, literalText, type ForLoop, type Pipeline, type Redirect, type Script, type SimpleCommand, type Word } from "./ast";
import { lex, type RedirOperator, type Token } from "./lexer";

export type ParseResult = { ok: true; script: Script } | { ok: false; error: string };

class ParseError extends Error {
  /** Ligne de l'erreur quand elle n'est pas celle du jeton courant (mot-clé déjà lu). */
  line?: number;
}

const near = (tok: string) => new ParseError(`bash: syntax error near unexpected token \`${tok}'`);
const unexpectedEof = () => new ParseError("bash: syntax error: unexpected end of file");
const unsimulated = (op: string) => new ParseError(`(CyberLab) l'opérateur « ${op} » n'est pas simulé.`);

export const BACKGROUND_MESSAGE = "(CyberLab) les tâches de fond (&) ne sont pas simulées";

/** Boucles `for` imbriquées au plus (analyse et exécution récursives : pile JavaScript bornée). */
export const MAX_FOR_NESTING = 32;

/**
 * Caractères d'une ligne de script (`bash f`, `bash -c`, `source`) : les lignes restent courtes comme à
 * l'invite, et aucune analyse ou expansion (accolades, `$((…))`…) ne reçoit de texte démesuré (P7-R23).
 */
export const MAX_SCRIPT_LINE = 4096;

/** Mots réservés de bash en tête de commande : structures pas (encore) simulées (`for` l'est). */
const RESERVED = new Set([
  "while", "until", "if", "then", "else", "elif", "fi", "case", "esac",
  "select", "function", "time", "coproc", "{", "}", "!", "[[", "]]",
]);

/** `NOM=valeur` ou `NOM+=valeur`. */
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;

function tokenText(t: Token): string {
  if (t.kind === "word") return t.word.raw;
  if (t.kind === "op") return t.op === "\n" ? "newline" : t.op;
  return `${t.fd ?? ""}${t.op}`;
}

function isAssignment(w: Word): boolean {
  const first = w.segments[0];
  return first?.kind === "literal" && ASSIGNMENT.test(first.text);
}

/** Mot littéral sans guillemets ni développement égal à `text` (mot-clé possible). */
function isKeyword(w: Word, text: string): boolean {
  return w.segments.length === 1 && w.segments[0].kind === "literal" && w.segments[0].text === text;
}

function isReserved(w: Word): boolean {
  return w.segments.length === 1 && w.segments[0].kind === "literal" && RESERVED.has(w.segments[0].text);
}

function toRedirect(op: RedirOperator, fd: number | null, target: Word): Redirect {
  if (op === "<<" || op === "<<<" || op === "<&" || op === "<>") throw unsimulated(op);
  if (fd !== null && fd > 2) {
    throw new ParseError("(CyberLab) les descripteurs de fichier autres que 0, 1 et 2 ne sont pas simulés.");
  }
  const n = fd as 0 | 1 | 2 | null;
  switch (op) {
    case "<":
      if (n !== null && n !== 0) throw unsimulated(`${n}<`);
      return { fd: 0, op: "<", target };
    case "&>":
      return { fd: "&", op: ">", target };
    case "&>>":
      return { fd: "&", op: ">>", target };
    default: {
      if (n === 0) throw unsimulated(`0${op}`);
      return { fd: n ?? 1, op: op === ">|" ? ">" : op, target };
    }
  }
}

class Parser {
  pos = 0;
  /** Boucles `for` ouvertes autour de la position courante. */
  private loops = 0;
  /** `eofLine` : ligne d'une erreur en fin de texte (après la dernière ligne). */
  constructor(
    private readonly tokens: Token[],
    private readonly eofLine = 1,
  ) {}

  /** Ligne où l'analyse s'est arrêtée : celle du jeton courant, ou la fin du texte. */
  errorLine(e: ParseError): number {
    return e.line ?? this.tokens[this.pos]?.line ?? this.eofLine;
  }

  /** Plus aucun jeton à lire. */
  get atEnd(): boolean {
    return this.pos >= this.tokens.length;
  }

  peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private isOp(op: string): boolean {
    const t = this.peek();
    return t?.kind === "op" && t.op === op;
  }

  skipNewlines(): void {
    while (this.isOp("\n")) this.pos++;
  }

  /** Mot-clé `text` à la position courante. */
  private isWord(text: string): boolean {
    const t = this.peek();
    return t?.kind === "word" && isKeyword(t.word, text);
  }

  /** Erreur au jeton courant (fin de texte : `unexpected end of file`). */
  private unexpected(): ParseError {
    const t = this.peek();
    return t ? near(tokenText(t)) : unexpectedEof();
  }

  /** Liste de commandes ; s'arrête avant le mot-clé `end` (`done` d'une boucle) s'il est donné. */
  script(end?: string): Script {
    const items: Script["items"] = [];
    let op: ";" | null = null;
    for (;;) {
      this.skipNewlines();
      if (!this.peek()) break;
      if (end !== undefined && this.isWord(end)) break;
      items.push({ op, pipeline: this.pipeline() });
      while (this.isOp("&&") || this.isOp("||")) {
        const andOr = (this.tokens[this.pos++] as { op: "&&" | "||" }).op;
        this.skipNewlines();
        if (!this.peek()) throw unexpectedEof();
        items.push({ op: andOr, pipeline: this.pipeline() });
      }
      const t = this.peek();
      if (!t) break;
      if (t.kind === "op" && (t.op === ";" || t.op === "\n")) {
        this.pos++;
        op = ";";
        continue;
      }
      if (t.kind === "op" && t.op === "&") throw new ParseError(BACKGROUND_MESSAGE);
      throw near(tokenText(t));
    }
    return { kind: "list", items };
  }

  /**
   * Une ligne d'un script : commandes jusqu'au retour à la ligne (`a; b && c`, une boucle sur plusieurs
   * lignes), comme bash qui lit et exécute un script ligne par ligne. `terminated` : la ligne finit par un
   * retour à la ligne (sinon par la fin du texte).
   */
  unit(): { script: Script; terminated: boolean } {
    const items: Script["items"] = [];
    let op: ";" | null = null;
    for (;;) {
      items.push({ op, pipeline: this.pipeline() });
      while (this.isOp("&&") || this.isOp("||")) {
        const andOr = (this.tokens[this.pos++] as { op: "&&" | "||" }).op;
        this.skipNewlines();
        if (!this.peek()) throw unexpectedEof();
        items.push({ op: andOr, pipeline: this.pipeline() });
      }
      const done = (terminated: boolean) => ({ script: { kind: "list" as const, items }, terminated });
      const t = this.peek();
      if (!t) return done(false);
      if (t.kind === "op" && t.op === "\n") {
        this.pos++;
        return done(true);
      }
      if (t.kind === "op" && t.op === ";") {
        this.pos++;
        const n = this.peek();
        if (!n) return done(false);
        if (n.kind === "op" && n.op === "\n") {
          this.pos++;
          return done(true);
        }
        op = ";";
        continue;
      }
      if (t.kind === "op" && t.op === "&") throw new ParseError(BACKGROUND_MESSAGE);
      throw near(tokenText(t));
    }
  }

  private pipeline(): Pipeline {
    const commands = [this.command()];
    for (;;) {
      if (this.isOp("|&")) throw unsimulated("|&");
      if (!this.isOp("|")) return { commands };
      this.pos++;
      this.skipNewlines();
      if (!this.peek()) throw unexpectedEof();
      commands.push(this.command());
    }
  }

  /** `for NOM [in MOTS] ; do LISTE ; done [redirections]` (le `for` est le jeton courant). */
  private forLoop(): ForLoop {
    const line = this.tokens[this.pos].line;
    if (this.loops >= MAX_FOR_NESTING) throw new ParseError(`(CyberLab) boucles for imbriquées limitées à ${MAX_FOR_NESTING}.`);
    this.loops++;
    try {
      return this.forBody(line);
    } finally {
      this.loops--;
    }
  }

  private forBody(line: number): ForLoop {
    this.pos++;
    const nameTok = this.peek();
    if (!nameTok) throw near("newline");
    if (nameTok.kind !== "word") throw near(tokenText(nameTok));
    const name = literalText(nameTok.word);
    if (name === null || !isName(name)) throw new ParseError(`bash: \`${nameTok.word.raw}': not a valid identifier`);
    this.pos++;
    let items: Word[] | null = null;
    this.skipNewlines();
    if (this.isWord("in")) {
      this.pos++;
      items = [];
      for (let t = this.peek(); t?.kind === "word"; t = this.peek()) {
        items.push(t.word);
        this.pos++;
      }
      if (!this.isOp(";") && !this.isOp("\n")) throw this.unexpected();
      this.pos++;
    } else if (this.isOp(";")) {
      this.pos++;
    }
    this.skipNewlines();
    if (!this.isWord("do")) throw this.unexpected();
    this.pos++;
    const body = this.script("done");
    if (!this.isWord("done")) throw this.unexpected();
    if (body.items.length === 0) throw near("done");
    this.pos++;
    const redirects: Redirect[] = [];
    for (let t = this.peek(); t?.kind === "redir"; t = this.peek()) {
      this.pos++;
      const target = this.peek();
      if (!target) throw near("newline");
      if (target.kind !== "word") throw near(tokenText(target));
      this.pos++;
      redirects.push(toRedirect(t.op, t.fd, target.word));
    }
    const after = this.peek();
    if (after?.kind === "word" || (after?.kind === "op" && after.op === "(")) throw near(tokenText(after));
    return { kind: "for", line, name, items, body, redirects };
  }

  private command(): SimpleCommand {
    const first = this.peek();
    if (first?.kind === "op") {
      if (first.op === "(") throw new ParseError("(CyberLab) les sous-shells « ( … ) » ne sont pas simulés.");
      throw near(tokenText(first));
    }
    if (first?.kind === "word" && isKeyword(first.word, "for")) return this.forLoop();
    if (first?.kind === "word" && (isKeyword(first.word, "do") || isKeyword(first.word, "done"))) throw near(first.word.raw);
    const line = first?.line;
    const assignments: Word[] = [];
    const words: Word[] = [];
    const redirects: Redirect[] = [];
    for (;;) {
      const t = this.peek();
      if (!t) break;
      if (t.kind === "word") {
        this.pos++;
        if (words.length === 0 && isAssignment(t.word)) assignments.push(t.word);
        else {
          if (words.length === 0 && assignments.length === 0 && redirects.length === 0 && isReserved(t.word)) {
            const e = new ParseError(`(CyberLab) le mot-clé « ${t.word.raw} » n'est pas simulé.`);
            e.line = t.line;
            throw e;
          }
          words.push(t.word);
        }
      } else if (t.kind === "redir") {
        this.pos++;
        const target = this.peek();
        if (!target) throw near("newline");
        if (target.kind !== "word") throw near(tokenText(target));
        this.pos++;
        redirects.push(toRedirect(t.op, t.fd, target.word));
      } else if (t.op === "(") {
        // `nom() { … }` : définition de fonction.
        const next = this.tokens[this.pos + 1];
        if (words.length === 1 && assignments.length === 0 && redirects.length === 0 && next?.kind === "op" && next.op === ")") {
          throw new ParseError("(CyberLab) les fonctions ne sont pas simulées.");
        }
        throw near("(");
      } else {
        break;
      }
    }
    return { kind: "simple", line, assignments, words, redirects };
  }
}

/** Analyse une ligne ou un script en liste de tubes, comme bash (sans rien développer). */
export function parseScript(text: string): ParseResult {
  const lexed = lex(text);
  if (!lexed.ok) return { ok: false, error: lexed.error };
  try {
    return { ok: true, script: new Parser(lexed.tokens).script() };
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, error: e.message };
    throw e;
  }
}

/** Étape d'un script lu ligne par ligne : une ligne à exécuter, ou l'erreur qui arrête le script. */
export type ScriptStep =
  | { kind: "run"; line: number; script: Script }
  /** `near` : erreur « syntax error near unexpected token » (bash affiche ensuite la ligne fautive). */
  | { kind: "error"; line: number; error: string; near: boolean };

/**
 * Lecture d'un script comme bash : une ligne (ou une structure sur plusieurs lignes) est analysée puis
 * exécutée avant la suivante ; une erreur de syntaxe n'arrête le script qu'à sa ligne (les précédentes
 * ont été exécutées). Le texte est découpé une seule fois.
 */
export class ScriptReader {
  private readonly parser: Parser;
  private readonly lexError: { error: string; line: number } | null;
  private failed = false;
  readonly lines: string[];

  constructor(text: string) {
    this.lines = text.split("\n");
    // Une ligne trop longue arrête le script là (P7-R23) : seul le texte d'avant est analysé, puis l'erreur
    // est signalée comme un guillemet non fermé (une structure ouverte avant elle n'est pas exécutée).
    const long = this.lines.findIndex((l) => l.length > MAX_SCRIPT_LINE);
    const kept = long === -1 ? text : this.lines.slice(0, long).join("\n") + (long > 0 ? "\n" : "");
    const lexed = lex(kept);
    // Le texte coupé avant la ligne trop longue peut sembler inachevé (guillemet ouvert avant elle) : c'est
    // la longueur de la ligne qui est signalée.
    this.lexError =
      long !== -1 ? { error: `(CyberLab) ligne limitée à ${MAX_SCRIPT_LINE} caractères`, line: long + 1 } : lexed.ok ? null : { error: lexed.error, line: lexed.line };
    // Fin de texte : la ligne qui suit le dernier retour à la ligne (comme le compteur de lignes de bash).
    this.parser = new Parser(lexed.tokens, this.lines.length);
  }

  /** Ligne suivante, ou `null` à la fin (et après une erreur). */
  next(): ScriptStep | null {
    if (this.failed) return null;
    const p = this.parser;
    p.skipNewlines();
    const lexFailure = (): ScriptStep => {
      this.failed = true;
      return { kind: "error", line: this.lexError!.line, error: this.lexError!.error, near: false };
    };
    const first = p.peek();
    if (!first) return this.lexError ? lexFailure() : null;
    try {
      const { script, terminated } = p.unit();
      // Ligne coupée par le mot qui n'a pas pu être lu (guillemet non fermé) : elle n'est pas exécutée.
      if (!terminated && this.lexError) return lexFailure();
      return { kind: "run", line: first.line, script };
    } catch (e) {
      if (!(e instanceof ParseError)) throw e;
      if (this.lexError && p.atEnd) return lexFailure();
      this.failed = true;
      return { kind: "error", line: p.errorLine(e), error: e.message, near: e.message.includes("near unexpected token") };
    }
  }
}

/**
 * Façade pour l'interface : mots d'une ligne qui n'est qu'une commande simple (sans `;`, `&&`, tube,
 * redirection, affectation ni développement `$`), guillemets retirés ; sinon `null`.
 */
export function simpleCommandArgv(line: string): string[] | null {
  const parsed = parseScript(line);
  if (!parsed.ok || parsed.script.items.length !== 1) return null;
  const cmds = parsed.script.items[0].pipeline.commands;
  const cmd = cmds[0];
  if (cmds.length !== 1 || cmd.kind !== "simple" || cmd.redirects.length > 0 || cmd.assignments.length > 0) return null;
  const argv: string[] = [];
  for (const w of cmd.words) {
    const text = literalText(w);
    if (text === null) return null;
    argv.push(text);
  }
  return argv.length > 0 ? argv : null;
}
