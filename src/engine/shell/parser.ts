import { literalText, type ForLoop, type Pipeline, type Redirect, type Script, type SimpleCommand, type Word } from "./ast";
import { lex, type RedirOperator, type Token } from "./lexer";

export type ParseResult = { ok: true; script: Script } | { ok: false; error: string };

class ParseError extends Error {}

const near = (tok: string) => new ParseError(`bash: syntax error near unexpected token \`${tok}'`);
const unexpectedEof = () => new ParseError("bash: syntax error: unexpected end of file");
const unsimulated = (op: string) => new ParseError(`(CyberLab) l'opérateur « ${op} » n'est pas simulé.`);

export const BACKGROUND_MESSAGE = "(CyberLab) les tâches de fond (&) ne sont pas simulées";

/** Mots réservés de bash en tête de commande : structures pas (encore) simulées (`for` l'est). */
const RESERVED = new Set([
  "while", "until", "if", "then", "else", "elif", "fi", "case", "esac",
  "select", "function", "time", "coproc", "{", "}", "!", "[[", "]]",
]);

/** `NOM=valeur` ou `NOM+=valeur`. */
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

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
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private isOp(op: string): boolean {
    const t = this.peek();
    return t?.kind === "op" && t.op === op;
  }

  private skipNewlines(): void {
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
    this.pos++;
    const nameTok = this.peek();
    if (!nameTok) throw near("newline");
    if (nameTok.kind !== "word") throw near(tokenText(nameTok));
    const name = literalText(nameTok.word);
    if (name === null || !NAME.test(name)) throw new ParseError(`bash: \`${nameTok.word.raw}': not a valid identifier`);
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
    return { kind: "for", name, items, body, redirects };
  }

  private command(): SimpleCommand {
    const first = this.peek();
    if (first?.kind === "op") {
      if (first.op === "(") throw new ParseError("(CyberLab) les sous-shells « ( … ) » ne sont pas simulés.");
      throw near(tokenText(first));
    }
    if (first?.kind === "word" && isKeyword(first.word, "for")) return this.forLoop();
    if (first?.kind === "word" && (isKeyword(first.word, "do") || isKeyword(first.word, "done"))) throw near(first.word.raw);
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
            throw new ParseError(`(CyberLab) le mot-clé « ${t.word.raw} » n'est pas simulé.`);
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
        throw near("(");
      } else {
        break;
      }
    }
    return { kind: "simple", assignments, words, redirects };
  }
}

/** Analyse une ligne ou un script en liste de tubes, comme bash (sans rien développer). */
export function parseScript(text: string): ParseResult {
  const lexed = lex(text);
  if (!lexed.ok) return lexed;
  try {
    return { ok: true, script: new Parser(lexed.tokens).script() };
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, error: e.message };
    throw e;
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
