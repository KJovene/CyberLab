import { VfsError, vfsMessage } from "../world/vfs";
import { unsupportedOption } from "./fs";
import { grep } from "./grep";
import { fromBytes, readInputs, TextOutput, toBytes } from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";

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
  manual: {
    synopsis: ["head [-n n] [-c n] [-qv] [fichier...]"],
    description: [
      "head affiche le début d'un fichier : les 10 premières lignes par défaut. Avec plusieurs fichiers, chacun est précédé de « ==> nom <== ». Sans fichier, head lit ce qu'on lui envoie par un tube.",
    ],
    options: [
      ["-n n", "les n premières lignes (aussi --lines=n ; -5 vaut -n 5) ; -n -n : tout sauf les n dernières."],
      ["-c n", "les n premiers octets (aussi --bytes=n)."],
      ["-q", "jamais de ligne « ==> nom <== » (aussi --quiet)."],
      ["-v", "toujours la ligne « ==> nom <== » (aussi --verbose)."],
    ],
    examples: [
      ["head -n 3 /etc/passwd", "les trois premiers comptes."],
      ["head -5 /var/log/auth.log", "raccourci de -n 5."],
      ["head -c 16 /bin/ls | xxd", "les 16 premiers octets d'un programme."],
    ],
    notSimulated: "-z.",
    seeAlso: ["tail", "cat", "sed"],
  },
  run: headTail("head"),
};

const tail: Command = {
  name: "tail",
  summary: "Affiche les dernières lignes d'un fichier.",
  manual: {
    synopsis: ["tail [-n n] [-c n] [-qv] [fichier...]"],
    description: [
      "tail affiche la fin d'un fichier : les 10 dernières lignes par défaut. C'est la façon rapide de lire les événements les plus récents d'un journal. Sans fichier, tail lit ce qu'on lui envoie par un tube.",
    ],
    options: [
      ["-n n", "les n dernières lignes (aussi --lines=n ; -5 vaut -n 5) ; -n +n : à partir de la ligne n."],
      ["-c n", "les n derniers octets (aussi --bytes=n)."],
      ["-q", "jamais de ligne « ==> nom <== » (aussi --quiet)."],
      ["-v", "toujours la ligne « ==> nom <== » (aussi --verbose)."],
    ],
    examples: [
      ["tail /var/log/auth.log", "les 10 dernières lignes du journal d'authentification."],
      ["tail -n 3 /etc/passwd", "les derniers comptes créés."],
      ["tail -n +2 /etc/hosts", "tout sauf la première ligne."],
    ],
    notSimulated: "-f et -F (suivre un fichier qui grandit), -s, --pid.",
    seeAlso: ["head", "less"],
  },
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
  manual: {
    synopsis: ["base64 [-d] [fichier]"],
    description: [
      "base64 transforme du texte en base64, une écriture qui n'utilise que des lettres, des chiffres, + et /. On la croise souvent pour transporter des données ou cacher un message.",
      "Attention : le base64 n'est pas du chiffrement ; n'importe qui peut le décoder. Sans fichier, base64 lit ce qu'on lui envoie par un tube.",
    ],
    options: [["-d", "décode du base64 vers le texte d'origine (aussi --decode)."]],
    notSimulated: "-w (largeur des lignes), -i.",
    examples: [
      ["echo -n bonjour | base64", "affiche Ym9uam91cg==."],
      ["echo Ym9uam91cg== | base64 -d", "décode : bonjour."],
    ],
    seeAlso: ["xxd", "md5sum"],
  },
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
  manual: {
    synopsis: ["whoami"],
    description: [
      "whoami affiche le nom du compte sous lequel tu travailles. Après su, sudo -i ou ssh, c'est la façon la plus rapide de vérifier qui tu es devenu.",
    ],
    examples: [
      ["whoami", "affiche par exemple recrue."],
      ["sudo whoami", "affiche root si sudo t'y autorise."],
    ],
    seeAlso: ["id", "groups", "su", "sudo"],
  },
  run({ session }) {
    return { stdout: session.cred.user + "\n", exitCode: 0 };
  },
};

/** Séquence d'échappement écrite par `clear` (terminal xterm). */
export const CLEAR_SEQUENCE = "\x1b[H\x1b[2J\x1b[3J";

const clear: Command = {
  name: "clear",
  summary: "Efface l'écran du terminal.",
  manual: {
    synopsis: ["clear"],
    description: [
      "clear vide l'écran du terminal pour repartir sur une page propre. Ton historique de commandes (history) n'est pas effacé.",
    ],
    notSimulated: "-x, -T.",
    examples: [["clear", "efface l'écran."]],
    seeAlso: ["history"],
  },
  run({ argv }) {
    const option = argv.slice(1).find((a) => a.startsWith("-") && a.length > 1);
    if (option !== undefined) return unsupportedOption("clear", option);
    // Le shell efface l'écran quand la sortie va au terminal ; sinon la séquence est écrite (fichier, tube).
    return { stdout: CLEAR_SEQUENCE, exitCode: 0, clear: true };
  },
};

const history: Command = {
  name: "history",
  summary: "Affiche les commandes déjà tapées.",
  manual: {
    synopsis: ["history [n]"],
    description: [
      "history affiche la liste numérotée des commandes tapées pendant cette session ; avec un nombre n, seulement les n dernières. La flèche du haut du clavier rappelle aussi les commandes précédentes.",
      "Le shell sait les relancer : !! répète la dernière commande (sudo !! la relance avec sudo), !n la commande numéro n, !-2 l'avant-dernière, !texte la plus récente qui commence par texte, et !$ reprend le dernier mot de la commande précédente.",
    ],
    notSimulated: "les options (-c, -d, -w, -r…), !?texte? et les modificateurs (:s, :p…).",
    examples: [
      ["history", "toutes tes commandes de la session."],
      ["history 5", "les cinq dernières."],
      ["history | grep nmap", "retrouve tes anciens scans."],
    ],
    seeAlso: ["clear"],
  },
  run({ argv, session }): CommandResult {
    let args = argv.slice(1);
    if (args[0] === "--") args = args.slice(1);
    else if (args[0] !== undefined && args[0].startsWith("-") && args[0].length > 1) return unsupportedOption("history", args[0]);
    if (args.length > 1) return { stdout: "", stderr: "bash: history: too many arguments", exitCode: 1 };
    // `history n` : les n dernières lignes, comme bash.
    let first = 0;
    if (args.length === 1) {
      if (!/^\d+$/.test(args[0])) return { stdout: "", stderr: `bash: history: ${args[0]}: numeric argument required`, exitCode: 1 };
      first = Math.max(0, session.history.length - Number(args[0]));
    }
    const stdout = session.history
      .slice(first)
      .map((l, i) => `${String(first + i + 1).padStart(5, " ")}  ${l}\n`)
      .join("");
    return { stdout, exitCode: 0 };
  },
};

export const textCommands: Command[] = [grep, head, tail, base64, whoami, clear, history];
