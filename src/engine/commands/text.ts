import { RE2JS } from "re2js";
import { VfsError } from "../world/vfs";
import { unsupportedOption } from "./fs";
import type { Command, CommandContext, CommandResult } from "./types";

function lines(manual: string[]): string {
  return manual.join("\n");
}

const echo: Command = {
  name: "echo",
  summary: "Affiche du texte.",
  manual: lines([
    "echo [-n] [texte...]",
    "",
    "À quoi ça sert : afficher du texte, ou en envoyer à une autre commande avec un pipe (|).",
    "",
    "Options courantes :",
    "  -n  n'ajoute pas de retour à la ligne final",
    "      Exemple : echo -n bonjour | base64",
    "",
    "Exemple : echo Salut le monde",
  ]),
  run({ argv }) {
    let args = argv.slice(1);
    let newline = true;
    while (args.length > 0 && /^-[neE]+$/.test(args[0])) {
      if (args[0] !== "-n" && /^-n+$/.test(args[0]) === false) return unsupportedOption("echo", args[0]);
      newline = false;
      args = args.slice(1);
    }
    return { stdout: args.join(" ") + (newline ? "\n" : ""), exitCode: 0 };
  },
};

/** Lit les fichiers donnés (ou stdin si aucun) ; renvoie les contenus ou une erreur. */
function readInputs(
  tool: string,
  ctx: CommandContext,
  files: string[],
): { inputs: { name: string; content: string }[]; stderr: string; exitCode: number } {
  const { session, host, events, stdin } = ctx;
  if (files.length === 0) return { inputs: [{ name: "(standard input)", content: stdin }], stderr: "", exitCode: 0 };
  const inputs: { name: string; content: string }[] = [];
  let stderr = "";
  let exitCode = 0;
  for (const f of files) {
    const abs = host.vfs.resolve(session.cwd, f, session.home);
    try {
      inputs.push({ name: f, content: host.vfs.read(abs) });
      events.emit({ type: "file_read", host: host.ip, path: abs });
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      const reason = e.code === "EISDIR" ? "Is a directory" : "No such file or directory";
      stderr += `${tool}: ${f}: ${reason}\n`;
      exitCode = 1;
    }
  }
  return { inputs, stderr: stderr.replace(/\n$/, ""), exitCode };
}

function splitLines(content: string): string[] {
  if (content === "") return [];
  const parts = content.split("\n");
  if (parts[parts.length - 1] === "") parts.pop();
  return parts;
}

function headTail(tool: "head" | "tail"): Command["run"] {
  return (ctx) => {
    let count = 10;
    const files: string[] = [];
    const args = ctx.argv.slice(1);
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "-n") {
        const v = args[++i];
        if (v === undefined || !/^\d+$/.test(v)) {
          return { stdout: "", stderr: `${tool}: invalid number of lines: '${v ?? ""}'`, exitCode: 1 };
        }
        count = Number(v);
      } else if (/^-\d+$/.test(a)) {
        count = Number(a.slice(1));
      } else if (a.startsWith("-") && a.length > 1) {
        return unsupportedOption(tool, a);
      } else {
        files.push(a);
      }
    }
    const { inputs, stderr, exitCode } = readInputs(tool, ctx, files);
    let stdout = "";
    inputs.forEach((inp, idx) => {
      const ls = splitLines(inp.content);
      const picked = count === 0 ? [] : tool === "head" ? ls.slice(0, count) : ls.slice(-count);
      if (inputs.length > 1) stdout += `${idx > 0 ? "\n" : ""}==> ${inp.name} <==\n`;
      stdout += picked.map((l) => l + "\n").join("");
    });
    return { stdout, stderr, exitCode };
  };
}

const head: Command = {
  name: "head",
  summary: "Affiche les premières lignes d'un fichier.",
  manual: lines([
    "head [-n N] [fichier...]",
    "",
    "À quoi ça sert : lire le début d'un fichier sans l'afficher en entier.",
    "Par défaut, head affiche les 10 premières lignes.",
    "",
    "Options courantes :",
    "  -n N  affiche les N premières lignes",
    "        Exemple : head -n 3 notes/todo.txt",
    "  -N    raccourci de -n N",
    "        Exemple : head -5 notes/todo.txt",
    "",
    "Sans fichier, head lit ce qu'on lui envoie par un pipe.",
    "Exemple : cat mission.txt | head -n 2",
  ]),
  run: headTail("head"),
};

const tail: Command = {
  name: "tail",
  summary: "Affiche les dernières lignes d'un fichier.",
  manual: lines([
    "tail [-n N] [fichier...]",
    "",
    "À quoi ça sert : lire la fin d'un fichier, par exemple les dernières lignes d'un journal.",
    "Par défaut, tail affiche les 10 dernières lignes.",
    "",
    "Options courantes :",
    "  -n N  affiche les N dernières lignes",
    "        Exemple : tail -n 1 notes/todo.txt",
    "  -N    raccourci de -n N",
    "        Exemple : tail -5 notes/todo.txt",
    "",
    "Sans fichier, tail lit ce qu'on lui envoie par un pipe.",
    "Exemple : cat mission.txt | tail -n 2",
  ]),
  run: headTail("tail"),
};

const MAX_PATTERN_LENGTH = 256;

function makeMatcher(pattern: string, ignoreCase: boolean): (line: string) => boolean {
  try {
    // Moteur à temps linéaire (RE2) : aucun motif ne peut figer le simulateur (ReDoS).
    const re = RE2JS.compile(pattern, ignoreCase ? RE2JS.CASE_INSENSITIVE : 0);
    return (line) => re.matcher(line).find();
  } catch {
    const needle = ignoreCase ? pattern.toLowerCase() : pattern;
    return (line) => (ignoreCase ? line.toLowerCase() : line).includes(needle);
  }
}

const grep: Command = {
  name: "grep",
  summary: "Cherche un motif dans des fichiers ou dans une sortie.",
  manual: lines([
    "grep [-i] [-v] [-n] motif [fichier...]",
    "",
    "À quoi ça sert : filtrer les lignes qui contiennent un motif (un mot, ou une expression régulière simple).",
    "",
    "Options courantes :",
    "  -i  ignore la casse (majuscules/minuscules)",
    "      Exemple : grep -i scan notes/todo.txt",
    "  -v  inverse : garde les lignes qui NE contiennent PAS le motif",
    "      Exemple : grep -v scanner notes/todo.txt",
    "  -n  préfixe chaque ligne par son numéro",
    "      Exemple : grep -n vis notes/todo.txt",
    "",
    "Sans fichier, grep lit ce qu'on lui envoie par un pipe.",
    "Exemple : cat notes/todo.txt | grep vis",
    "Code de retour : 0 si une ligne correspond, 1 sinon.",
  ]),
  run(ctx) {
    let ignoreCase = false;
    let invert = false;
    let numbers = false;
    const positional: string[] = [];
    for (const a of ctx.argv.slice(1)) {
      if (positional.length === 0 && a.startsWith("-") && a.length > 1) {
        for (const ch of a.slice(1)) {
          if (ch === "i") ignoreCase = true;
          else if (ch === "v") invert = true;
          else if (ch === "n") numbers = true;
          else return unsupportedOption("grep", a.startsWith("--") ? a : `-${ch}`);
        }
      } else {
        positional.push(a);
      }
    }
    const pattern = positional[0];
    if (pattern === undefined) {
      return { stdout: "", stderr: "Usage: grep [OPTION]... PATTERNS [FILE]...", exitCode: 2 };
    }
    if (pattern.length > MAX_PATTERN_LENGTH) {
      return { stdout: "", stderr: `grep: motif trop long (${MAX_PATTERN_LENGTH} caractères au maximum dans CyberLab)`, exitCode: 2 };
    }
    const files = positional.slice(1);
    const matches = makeMatcher(pattern, ignoreCase);
    const { inputs, stderr, exitCode: readCode } = readInputs("grep", ctx, files);
    const prefixFile = files.length > 1;
    let stdout = "";
    let found = false;
    for (const inp of inputs) {
      splitLines(inp.content).forEach((l, i) => {
        if (matches(l) === invert) return;
        found = true;
        stdout += `${prefixFile ? inp.name + ":" : ""}${numbers ? i + 1 + ":" : ""}${l}\n`;
      });
    }
    const exitCode = readCode !== 0 ? 2 : found ? 0 : 1;
    return { stdout, stderr, exitCode };
  },
};

function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function decodeBase64(b64: string): string {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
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
    const { inputs, stderr, exitCode } = readInputs("base64", ctx, files.slice(0, 1));
    if (exitCode !== 0) return { stdout: "", stderr, exitCode };
    const content = inputs[0].content;
    if (decode) {
      try {
        return { stdout: decodeBase64(content.replace(/\s+/g, "")), exitCode: 0 };
      } catch {
        return { stdout: "", stderr: "base64: invalid input", exitCode: 1 };
      }
    }
    const enc = encodeBase64(content);
    const wrapped = enc.match(/.{1,76}/g)?.join("\n") ?? "";
    return { stdout: wrapped + "\n", exitCode: 0 };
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
    return { stdout: session.user + "\n", exitCode: 0 };
  },
};

const id: Command = {
  name: "id",
  summary: "Affiche ton identité (uid, gid, groupes).",
  manual: lines([
    "id",
    "",
    "À quoi ça sert : afficher ton numéro d'utilisateur (uid), ton groupe principal (gid)",
    "et les groupes auxquels tu appartiens. L'uid 0 est celui de root, l'administrateur.",
    "Exemple : id   affiche uid=1000(recrue) gid=1000(recrue) groups=1000(recrue).",
    "id ne prend aucune option dans CyberLab.",
  ]),
  run({ session }) {
    const u = session.user;
    return { stdout: `uid=1000(${u}) gid=1000(${u}) groups=1000(${u})\n`, exitCode: 0 };
  },
};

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
    return { stdout: "", exitCode: 0, clear: true };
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

export const textCommands: Command[] = [echo, grep, head, tail, base64, whoami, id, clear, history];
