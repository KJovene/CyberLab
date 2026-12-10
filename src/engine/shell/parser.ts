import { literalText, type Pipeline, type Redirect, type Script, type SimpleCommand, type Word } from "./ast";
import { lex, type RedirOperator, type Token } from "./lexer";

export type ParseResult = { ok: true; script: Script } | { ok: false; error: string };

class ParseError extends Error {}

const near = (tok: string) => new ParseError(`bash: syntax error near unexpected token \`${tok}'`);
const unexpectedEof = () => new ParseError("bash: syntax error: unexpected end of file");
const unsimulated = (op: string) => new ParseError(`(CyberLab) l'opérateur « ${op} » n'est pas simulé.`);

export const BACKGROUND_MESSAGE = "(CyberLab) les tâches de fond (&) ne sont pas simulées";

/** Mots réservés de bash en tête de commande : structures pas (encore) simulées. */
const RESERVED = new Set([
  "for", "while", "until", "if", "then", "else", "elif", "fi", "do", "done", "case", "esac",
  "select", "function", "time", "coproc", "{", "}", "!", "[[", "]]",
]);

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

function tokenText(t: Token): string {
  if (t.kind === "word") return t.word.raw;
  if (t.kind === "op") return t.op === "\n" ? "newline" : t.op;
  return `${t.fd ?? ""}${t.op}`;
}

function isAssignment(w: Word): boolean {
  const first = w.segments[0];
  return first?.kind === "literal" && ASSIGNMENT.test(first.text);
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

  script(): Script {
    const items: Script["items"] = [];
    let op: ";" | null = null;
    for (;;) {
      this.skipNewlines();
      if (!this.peek()) break;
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

  private command(): SimpleCommand {
    const first = this.peek();
    if (first?.kind === "op") {
      if (first.op === "(") throw new ParseError("(CyberLab) les sous-shells « ( … ) » ne sont pas simulés.");
      throw near(tokenText(first));
    }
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
