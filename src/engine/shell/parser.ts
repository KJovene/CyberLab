export type ParsedLine =
  | { ok: true; pipeline: string[][]; redirect?: { path: string; append: boolean } }
  | { ok: false; error: string };

type Token =
  | { kind: "word"; value: string }
  | { kind: "pipe" }
  | { kind: "redir"; append: boolean };

const DQ_ESCAPABLE = new Set(['"', "\\", "$", "`"]);

const fail = (error: string): ParsedLine => ({ ok: false, error });
const unexpected = (tok: string) => fail(`bash: syntax error near unexpected token \`${tok}'`);

const unsimulated = (op: string) => ({
  error: `(CyberLab) l'opérateur « ${op} » n'est pas simulé : tape les commandes une par une.`,
});

function tokenize(line: string): Token[] | { error: string } {
  const tokens: Token[] = [];
  let word = "";
  let inWord = false;
  const flush = () => {
    if (inWord) tokens.push({ kind: "word", value: word });
    word = "";
    inWord = false;
  };

  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end === -1) return { error: "bash: unexpected EOF while looking for matching `''" };
      word += line.slice(i + 1, end);
      inWord = true;
      i = end;
    } else if (c === '"') {
      inWord = true;
      let j = i + 1;
      for (; j < line.length && line[j] !== '"'; j++) {
        if (line[j] === "\\" && j + 1 < line.length && DQ_ESCAPABLE.has(line[j + 1])) j++;
        word += line[j];
      }
      if (j >= line.length) return { error: "bash: unexpected EOF while looking for matching `\"'" };
      i = j;
    } else if (c === "\\") {
      if (i + 1 < line.length) {
        word += line[i + 1];
        inWord = true;
        i++;
      }
    } else if (c === " " || c === "\t" || c === "\n") {
      flush();
    } else if (c === "$") {
      return { error: "(CyberLab) les variables et substitutions « $ » ne sont pas simulées." };
    } else if (c === ";" || c === "`" || c === "<" || c === "&") {
      const op = c === "&" && line[i + 1] === "&" ? "&&" : c;
      return unsimulated(op);
    } else if (c === "|") {
      if (line[i + 1] === "|") return unsimulated("||");
      flush();
      tokens.push({ kind: "pipe" });
    } else if (c === ">") {
      if (inWord && /^\d+$/.test(word) && /\d/.test(line[i - 1] ?? "")) return unsimulated(`${word}>`);
      flush();
      const append = line[i + 1] === ">";
      if (append) i++;
      tokens.push({ kind: "redir", append });
    } else {
      word += c;
      inWord = true;
    }
  }
  flush();
  return tokens;
}

export function parseLine(line: string): ParsedLine {
  const tokens = tokenize(line);
  if (!Array.isArray(tokens)) return fail(tokens.error);

  const pipeline: string[][] = [];
  let current: string[] = [];
  let redirect: { path: string; append: boolean } | undefined;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === "word") {
      if (redirect) return unexpected(t.value);
      current.push(t.value);
    } else if (t.kind === "pipe") {
      if (current.length === 0 || redirect) return unexpected("|");
      pipeline.push(current);
      current = [];
    } else {
      if (redirect) return unexpected(t.append ? ">>" : ">");
      const next = tokens[i + 1];
      if (!next) return unexpected("newline");
      if (next.kind !== "word") return unexpected(next.kind === "pipe" ? "|" : next.append ? ">>" : ">");
      redirect = { path: next.value, append: t.append };
      i++;
    }
  }

  if (current.length === 0) {
    if (pipeline.length > 0) return unexpected("|");
    return redirect ? { ok: true, pipeline, redirect } : { ok: true, pipeline: [] };
  }
  pipeline.push(current);
  return redirect ? { ok: true, pipeline, redirect } : { ok: true, pipeline };
}
