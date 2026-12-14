import { canRead, S_ISGID, S_ISUID, S_ISVTX } from "../world/perm";
import type { NodeInfo } from "../world/vfs";
import { baseName, fail, lines, reason, tools } from "./fileutil";
import { parseOptions } from "./fs";
import { checkBudget, MAX_FILE_ARGS, tooManyArgs } from "./limits";
import type { Command } from "./types";

/** `file` (5.4x) : type d'un fichier d'après des signatures fixes de son contenu. */

const ELF = "ELF 64-bit LSB pie executable, x86-64, version 1 (SYSV), dynamically linked, interpreter /lib64/ld-linux-x86-64.so.2, for GNU/Linux 3.2.0, stripped";

const FILE_USAGE = lines([
  "Usage: file [-bcCdEhikLlNnprsSvzZ0] [--apple] [--extension] [--mime-encoding]",
  "            [--mime-type] [-e <testname>] [-F <separator>]  [-f <namefile>]",
  "            [-m <magicfiles>] [-P <parameter=value>] [--exclude-quiet]",
  "            <file> ...",
  "       file -C [-m <magicfiles>]",
  "       file [--help]",
]);

const be32 = (s: string, at: number) => ((s.charCodeAt(at) << 24) | (s.charCodeAt(at + 1) << 16) | (s.charCodeAt(at + 2) << 8) | s.charCodeAt(at + 3)) >>> 0;
const le16 = (s: string, at: number) => s.charCodeAt(at) | (s.charCodeAt(at + 1) << 8);

const PNG_COLORS: Record<number, string> = { 0: "grayscale", 2: "RGB", 3: "colormap", 4: "gray+alpha", 6: "RGBA" };

/** Texte : ASCII ou UTF-8, lignes très longues, fins de ligne. */
function textKind(content: string, executable: boolean): string {
  const base = /[^\x00-\x7f]/.test(content) ? "Unicode text, UTF-8 text" : "ASCII text";
  const parts = [executable ? `${base} executable` : base];
  let longest = 0;
  for (const l of content.split("\n")) longest = Math.max(longest, l.replace(/\r$/, "").length);
  if (longest > 300) parts.push(`with very long lines (${longest})`);
  if (content.includes("\r\n")) parts.push("with CRLF line terminators");
  else if (!content.includes("\n")) parts.push("with no line terminators");
  return parts.join(", ");
}

/** Interpréteur d'une ligne `#!` : nom donné par `file`. */
function scriptKind(line: string): string {
  const m = /^#!\s*(\S+)(?:\s+(\S+))?/.exec(line);
  if (!m) return "a script";
  const prog = baseName(m[1]) === "env" && m[2] ? m[2] : baseName(m[1]);
  if (prog === "bash") return "Bourne-Again shell script";
  if (prog === "sh" || prog === "dash") return "POSIX shell script";
  if (/^python[\d.]*$/.test(prog)) return "Python script";
  if (prog === "perl") return "Perl script";
  if (prog === "ruby") return "Ruby script";
  return `a ${m[1]}${m[2] ? ` ${m[2]}` : ""} script`;
}

/** Type d'un contenu par signatures fixes (comme les « magic » de `file`). */
export function magic(content: string): string {
  if (content === "") return "empty";
  if (content.startsWith("\x7fELF")) return ELF;
  if (content.startsWith("\x89PNG\r\n\x1a\n")) {
    if (content.length < 29 || content.slice(12, 16) !== "IHDR") return "PNG image data";
    const color = PNG_COLORS[content.charCodeAt(25)] ?? "unknown";
    const interlace = content.charCodeAt(28) === 1 ? "interlaced" : "non-interlaced";
    return `PNG image data, ${be32(content, 16)} x ${be32(content, 20)}, ${content.charCodeAt(24)}-bit/color ${color}, ${interlace}`;
  }
  const gif = /^GIF8([79])a/.exec(content);
  if (gif) return content.length >= 10 ? `GIF image data, version 8${gif[1]}a, ${le16(content, 6)} x ${le16(content, 8)}` : "GIF image data";
  if (content.startsWith("\xff\xd8\xff")) return "JPEG image data";
  const pdf = /^%PDF-(\d\.\d)/.exec(content);
  if (pdf) return `PDF document, version ${pdf[1]}`;
  if (content.startsWith("PK\x03\x04")) return "Zip archive data, at least v2.0 to extract";
  if (content.startsWith("\x1f\x8b")) return "gzip compressed data, from Unix";
  // Caractères de contrôle (hors tabulation, fins de ligne, saut de page, échappement) : données binaires.
  if (/[\x00-\x07\x0e-\x1a\x1c-\x1f\x7f]/.test(content)) return "data";
  if (content.startsWith("#!")) return `${scriptKind(content.slice(0, content.indexOf("\n") === -1 ? undefined : content.indexOf("\n")))}, ${textKind(content, true)}`;
  const trimmed = content.trimStart();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      JSON.parse(content);
      return "JSON text data";
    } catch {
      // pas du JSON : texte
    }
  }
  if (content.startsWith("-----BEGIN OPENSSH PRIVATE KEY-----")) return "OpenSSH private key";
  if (content.startsWith("-----BEGIN RSA PRIVATE KEY-----")) return "PEM RSA private key";
  if (content.startsWith("-----BEGIN CERTIFICATE-----")) return "PEM certificate";
  if (content.startsWith("ssh-ed25519 ")) return "OpenSSH ED25519 public key";
  if (content.startsWith("ssh-rsa ")) return "OpenSSH RSA public key";
  if (trimmed.startsWith("<?xml")) return `XML 1.0 document, ${textKind(content, false)}`;
  if (/^<!doctype html|^<html/i.test(trimmed)) return `HTML document, ${textKind(content, false)}`;
  return textKind(content, false);
}

const fileCmd: Command = {
  name: "file",
  summary: "Devine le type d'un fichier d'après son contenu.",
  manual: {
    synopsis: ["file [-bLh] fichier..."],
    description: [
      "file devine ce que contient un fichier (texte, script, programme, image, archive, JSON…) en regardant ses premiers octets, sans se fier à son extension.",
      "Dans CyberLab, les types reconnus sont des signatures fixes : texte (ASCII, UTF-8), scripts, programmes ELF, JSON, PNG, GIF, JPEG, PDF, ZIP, gzip, clés SSH, HTML, XML.",
    ],
    options: [
      ["-b", "n'affiche pas le nom du fichier (aussi --brief)."],
      ["-L", "suit les liens symboliques (aussi --dereference)."],
      ["-h", "décrit le lien lui-même (par défaut ; aussi --no-dereference)."],
    ],
    examples: [
      ["file /etc/passwd", "un simple fichier texte."],
      ["file /usr/bin/*", "quels programmes sont en fait des scripts ?"],
      ["file -b /etc/hostname", "le type seul, sans le nom."],
    ],
    notSimulated: "-i (types MIME), -z, -f, les bases de signatures (magic).",
    seeAlso: ["strings", "xxd", "stat"],
  },
  run(ctx) {
    const o = parseOptions("file", ctx.argv.slice(1), { flags: "bLh", long: { "--brief": "b", "--dereference": "L", "--no-dereference": "h" } });
    if ("exitCode" in o) return o;
    if (o.operands.length === 0) return fail(FILE_USAGE);
    if (o.operands.length > MAX_FILE_ARGS) return tooManyArgs("file");
    const { vfs, cred, abs } = tools(ctx);
    const follow = o.flags.has("L");
    const describe = (name: string): string => {
      const a = abs(name);
      let info: NodeInfo;
      try {
        vfs.checkSlash(name, a, cred);
        info = vfs.inspect(a, { cred, follow: follow || name.endsWith("/") });
      } catch (e) {
        return `cannot open \`${name}' (${reason(e)})`;
      }
      if (info.kind === "symlink") return `${vfs.stat(a, cred) ? "" : "broken "}symbolic link to ${info.target}`;
      const special = [info.mode & S_ISUID ? "setuid" : "", info.mode & S_ISGID ? "setgid" : "", info.mode & S_ISVTX ? "sticky" : ""].filter(Boolean);
      if (info.kind === "dir") return [...special, "directory"].join(", ");
      if (info.device) return `character special (${info.device.major}/${info.device.minor})`;
      if (!canRead(info, cred)) return [...special, "regular file, no read permission"].join(", ");
      let content: string;
      try {
        content = vfs.read(a, cred);
      } catch (e) {
        return `cannot open \`${name}' (${reason(e)})`;
      }
      const kind = magic(content);
      return special.length > 0 ? `${special.join(", ")} ${kind}` : kind;
    };
    const width = Math.max(...o.operands.map((n) => n.length));
    let stdout = "";
    for (const name of o.operands) {
      checkBudget(ctx);
      const desc = describe(name);
      stdout += o.flags.has("b") ? `${desc}\n` : `${`${name}:`.padEnd(width + 1)} ${desc}\n`;
    }
    return { stdout, exitCode: 0 };
  },
};

export const fileTypeCommands: Command[] = [fileCmd];
