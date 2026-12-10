import { VfsError, vfsMessage } from "../world/vfs";
import { unsupportedOption } from "./fs";
import { grep } from "./grep";
import { fromBytes, readInputs, TextOutput, toBytes } from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";

function lines(manual: string[]): string {
  return manual.join("\n");
}

/** Message de l'outil GNU quand un fichier ne peut pas être lu. */
function readError(tool: string) {
  return (name: string, e: VfsError): string => {
    const reason = vfsMessage(e.code);
    if (tool === "head" || tool === "tail") {
      return e.code === "EISDIR" ? `${tool}: error reading '${name}': ${reason}` : `${tool}: cannot open '${name}' for reading: ${reason}`;
    }
    if (tool === "base64" && e.code === "EISDIR") return `base64: read error: ${reason}`;
    return `${tool}: ${name}: ${reason}`;
  };
}

/** Position qui suit la `n`-ième fin de ligne (ou la fin du texte). */
function afterLines(content: string, n: number): number {
  let pos = 0;
  for (let k = 0; k < n; k++) {
    const idx = content.indexOf("\n", pos);
    if (idx === -1) return content.length;
    pos = idx + 1;
  }
  return pos;
}

/** Nombre de lignes (une dernière ligne sans fin de ligne compte). */
function countLines(content: string): number {
  let n = 0;
  for (let idx = content.indexOf("\n"); idx !== -1; idx = content.indexOf("\n", idx + 1)) n++;
  return content !== "" && !content.endsWith("\n") ? n + 1 : n;
}

/** Les `n` dernières lignes, telles quelles. */
function lastLines(content: string, n: number): string {
  let pos = content.endsWith("\n") ? content.length - 1 : content.length;
  for (let k = 0; k < n; k++) {
    const idx = content.lastIndexOf("\n", pos - 1);
    if (idx === -1 || pos === 0) return content;
    pos = idx;
  }
  return content.slice(pos + 1);
}

/**
 * Sélection de `head`/`tail` : `-n N` (lignes), `-c N` (octets) ; `head -n -N` (tout sauf les N
 * dernières), `tail -n +N` (à partir de la N-ième). Le texte est rendu tel quel (sans fin de ligne ajoutée).
 */
interface Selection {
  unit: "lines" | "bytes";
  count: number;
  /** `head -n -N` : tout sauf les N dernières ; `tail -n +N` : à partir de la N-ième. */
  sign: "" | "-" | "+";
}

function pick(tool: "head" | "tail", p: Selection, content: string): string {
  if (p.unit === "bytes") {
    const bytes = toBytes(content);
    let part: Uint8Array;
    if (tool === "head") part = p.sign === "-" ? bytes.subarray(0, Math.max(0, bytes.length - p.count)) : bytes.subarray(0, p.count);
    else part = p.sign === "+" ? bytes.subarray(Math.max(0, p.count - 1)) : bytes.subarray(Math.max(0, bytes.length - p.count));
    return fromBytes(part);
  }
  if (tool === "head") {
    const n = p.sign === "-" ? Math.max(0, countLines(content) - p.count) : p.count;
    return content.slice(0, afterLines(content, n));
  }
  if (p.sign === "+") return content.slice(afterLines(content, Math.max(0, p.count - 1)));
  return p.count === 0 ? "" : lastLines(content, p.count);
}

/** Valeur de `-n`/`-c` : signe facultatif, nombre avec suffixe de GNU (`1K`). */
function parsePick(tool: "head" | "tail", unit: Selection["unit"], v: string): Selection | string {
  const m = /^([+-]?)(\d+)(b|[kKMG]i?B?|kB|MB|GB)?$/.exec(v);
  const what = unit === "lines" ? "lines" : "bytes";
  if (!m) return `${tool}: invalid number of ${what}: '${v}'`;
  const sign = m[1] as Selection["sign"];
  const mult: Record<string, number> = { "": 1, b: 512, K: 1024, k: 1024, KiB: 1024, kB: 1000, KB: 1000, M: 1024 ** 2, MiB: 1024 ** 2, MB: 1e6, G: 1024 ** 3, GiB: 1024 ** 3, GB: 1e9 };
  const f = mult[m[3] ?? ""];
  if (f === undefined) return `${tool}: invalid number of ${what}: '${v}'`;
  // `head -n +N` vaut `-n N` ; `tail -n -N` vaut `-n N`.
  const effective = (tool === "head" && sign === "+") || (tool === "tail" && sign === "-") ? "" : sign;
  return { unit, count: Math.min(Number(m[2]) * f, Number.MAX_SAFE_INTEGER), sign: effective };
}

function headTail(tool: "head" | "tail"): Command["run"] {
  return (ctx: CommandContext): CommandResult => {
    let p: Selection = { unit: "lines", count: 10, sign: "" };
    let headers: boolean | undefined;
    const files: string[] = [];
    const args = ctx.argv.slice(1);
    const set = (unit: Selection["unit"], v: string | undefined): CommandResult | null => {
      if (v === undefined) return { stdout: "", stderr: `${tool}: option requires an argument -- '${unit === "lines" ? "n" : "c"}'\nTry '${tool} --help' for more information.`, exitCode: 1 };
      const r = parsePick(tool, unit, v);
      if (typeof r === "string") return { stdout: "", stderr: r, exitCode: 1 };
      p = r;
      return null;
    };
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      let err: CommandResult | null = null;
      if (a === "--") {
        files.push(...args.slice(i + 1));
        break;
      } else if (a === "-n" || a === "-c") err = set(a === "-n" ? "lines" : "bytes", args[++i]);
      else if (/^-[nc]./.test(a)) err = set(a[1] === "n" ? "lines" : "bytes", a.slice(2));
      else if (a.startsWith("--lines=") || a.startsWith("--bytes=")) err = set(a.startsWith("--lines") ? "lines" : "bytes", a.slice(8));
      else if (/^-\d+$/.test(a)) p = { unit: "lines", count: Number(a.slice(1)), sign: "" };
      else if (a === "-q" || a === "--quiet" || a === "--silent") headers = false;
      else if (a === "-v" || a === "--verbose") headers = true;
      else if (a.startsWith("-") && a.length > 1) return unsupportedOption(tool, a);
      else files.push(a);
      if (err) return err;
    }
    const read = readInputs(tool, ctx, files, { error: readError(tool) });
    if ("exitCode" in read) return read;
    const { inputs, errors } = read;
    const showHeaders = headers ?? files.length > 1;
    const out = new TextOutput(ctx, tool);
    for (let idx = 0; idx < inputs.length; idx++) {
      const inp = inputs[idx];
      if (showHeaders && !out.add(`${idx > 0 ? "\n" : ""}==> ${inp.stdin ? "standard input" : inp.name} <==\n`)) break;
      if (!out.add(pick(tool, p, inp.content))) break;
    }
    return out.result(errors);
  };
}

const head: Command = {
  name: "head",
  summary: "Affiche les premières lignes d'un fichier.",
  manual: lines([
    "head [-n N] [-c N] [fichier...]",
    "",
    "À quoi ça sert : lire le début d'un fichier sans l'afficher en entier.",
    "Par défaut, head affiche les 10 premières lignes.",
    "",
    "Options courantes :",
    "  -n N   affiche les N premières lignes        Exemple : head -n 3 notes/todo.txt",
    "  -N     raccourci de -n N                     Exemple : head -5 notes/todo.txt",
    "  -n -N  tout sauf les N dernières lignes",
    "  -c N   affiche les N premiers octets         Exemple : head -c 16 fichier.bin | xxd",
    "",
    "Avec plusieurs fichiers, chacun est précédé de « ==> nom <== ».",
    "Sans fichier, head lit ce qu'on lui envoie par un pipe.",
    "Exemple : cat mission.txt | head -n 2",
  ]),
  run: headTail("head"),
};

const tail: Command = {
  name: "tail",
  summary: "Affiche les dernières lignes d'un fichier.",
  manual: lines([
    "tail [-n N] [-c N] [fichier...]",
    "",
    "À quoi ça sert : lire la fin d'un fichier, par exemple les dernières lignes d'un journal.",
    "Par défaut, tail affiche les 10 dernières lignes.",
    "",
    "Options courantes :",
    "  -n N   affiche les N dernières lignes        Exemple : tail -n 1 notes/todo.txt",
    "  -N     raccourci de -n N                     Exemple : tail -5 /var/log/auth.log",
    "  -n +N  à partir de la ligne N (saute un en-tête : tail -n +2 fichier.csv)",
    "  -c N   affiche les N derniers octets",
    "",
    "Sans fichier, tail lit ce qu'on lui envoie par un pipe.",
    "Exemple : cat mission.txt | tail -n 2",
    "Non simulé : -f (suivre un fichier qui grandit).",
  ]),
  run: headTail("tail"),
};

const CHUNK = 3 * 8192;

function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[])));
  }
  return parts.join("");
}

function decodeBase64(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

const base64: Command = {
  name: "base64",
  summary: "Encode ou décode du texte en base64.",
  manual: lines([
    "base64 [-d] [fichier]",
    "",
    "À quoi ça sert : transformer du texte en base64 (une écriture qui n'utilise que des lettres,",
    "chiffres, + et /), très courante pour cacher un message ou transporter des données.",
    "Attention : le base64 n'est PAS du chiffrement, n'importe qui peut le décoder.",
    "",
    "Options courantes :",
    "  (aucune)  encode l'entrée en base64",
    "            Exemple : echo -n bonjour | base64",
    "  -d        décode du base64 vers le texte d'origine",
    "            Exemple : echo Ym9uam91cg== | base64 -d",
    "",
    "Sans fichier, base64 lit ce qu'on lui envoie par un pipe.",
  ]),
  run(ctx) {
    let decode = false;
    const files: string[] = [];
    for (const a of ctx.argv.slice(1)) {
      if (a === "-d" || a === "--decode") decode = true;
      else if (a.startsWith("-") && a.length > 1) return unsupportedOption("base64", a);
      else files.push(a);
    }
    const read = readInputs("base64", ctx, files.slice(0, 1), { error: readError("base64"), fatal: true });
    if ("exitCode" in read) return read;
    const { inputs, errors } = read;
    if (errors.length > 0) return { stdout: "", stderr: errors.join("\n"), exitCode: 1 };
    const content = inputs[0].content;
    if (decode) {
      try {
        const decoded = new TextOutput(ctx, "base64");
        decoded.add(decodeBase64(content.replace(/\s+/g, "")));
        return decoded.result([]);
      } catch {
        return { stdout: "", stderr: "base64: invalid input", exitCode: 1 };
      }
    }
    const enc = encodeBase64(content);
    const out = new TextOutput(ctx, "base64");
    for (let i = 0; i < enc.length; i += 76) if (!out.add(`${enc.slice(i, i + 76)}\n`)) break;
    return out.result([]);
  },
};

const whoami: Command = {
  name: "whoami",
  summary: "Affiche ton nom d'utilisateur.",
  manual: lines([
    "whoami",
    "",
    "À quoi ça sert : savoir sous quel compte tu es connecté.",
    "Exemple : whoami   affiche recrue.",
    "whoami ne prend aucune option dans CyberLab.",
  ]),
  run({ session }) {
    return { stdout: session.cred.user + "\n", exitCode: 0 };
  },
};

/** Séquence d'échappement écrite par `clear` (terminal xterm). */
export const CLEAR_SEQUENCE = "\x1b[H\x1b[2J\x1b[3J";

const clear: Command = {
  name: "clear",
  summary: "Efface l'écran du terminal.",
  manual: lines([
    "clear",
    "",
    "À quoi ça sert : vider l'écran pour repartir sur une page propre.",
    "Ton historique de commandes (« history ») n'est pas effacé.",
  ]),
  run() {
    // Le shell efface l'écran quand la sortie va au terminal ; sinon la séquence est écrite (fichier, tube).
    return { stdout: CLEAR_SEQUENCE, exitCode: 0, clear: true };
  },
};

const history: Command = {
  name: "history",
  summary: "Affiche les commandes déjà tapées.",
  manual: lines([
    "history",
    "",
    "À quoi ça sert : revoir la liste numérotée des commandes tapées pendant cette session.",
    "Astuce : la flèche du haut du clavier rappelle aussi les commandes précédentes.",
    "Exemple : history | grep nmap   retrouve tes anciens scans.",
  ]),
  run({ session }): CommandResult {
    const stdout = session.history.map((l, i) => `${String(i + 1).padStart(5, " ")}  ${l}\n`).join("");
    return { stdout, exitCode: 0 };
  },
};

export const textCommands: Command[] = [grep, head, tail, base64, whoami, clear, history];
