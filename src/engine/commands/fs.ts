import { VfsError } from "../world/vfs";
import type { Command, CommandContext, CommandResult } from "./types";

function unsupportedOption(tool: string, opt: string): CommandResult {
  return {
    stdout: "",
    stderr: `${tool}: option '${opt}' non simulée dans CyberLab. Tape « man ${tool} » pour les options disponibles.`,
    exitCode: 2,
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatDate(d: Date): string {
  const day = String(d.getUTCDate()).padStart(2, " ");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${MONTHS[d.getUTCMonth()]} ${day} ${hh}:${mm}`;
}

const ls: Command = {
  name: "ls",
  summary: "Liste le contenu d'un répertoire.",
  manual:
    "ls [-l] [-a] [chemin...]\n\nListe les fichiers et répertoires.\n  -l  format détaillé (droits, taille, date)\n  -a  inclut les entrées cachées, dont . et ..",
  run({ argv, session, host, world }) {
    let long = false;
    let all = false;
    const paths: string[] = [];
    for (const arg of argv.slice(1)) {
      if (arg.startsWith("-") && arg.length > 1 && !arg.startsWith("--")) {
        for (const ch of arg.slice(1)) {
          if (ch === "l") long = true;
          else if (ch === "a") all = true;
          else return unsupportedOption("ls", `-${ch}`);
        }
      } else if (arg.startsWith("--")) {
        return unsupportedOption("ls", arg);
      } else {
        paths.push(arg);
      }
    }
    if (paths.length === 0) paths.push(".");

    const vfs = host.vfs;
    const date = formatDate(world.clock());
    const line = (abs: string, name: string): string => {
      if (!long) return name;
      if (vfs.stat(abs) === "dir") return `drwxr-xr-x 2 ${session.user} ${session.user} 4096 ${date} ${name}`;
      const size = vfs.read(abs).length;
      return `-rw-r--r-- 1 ${session.user} ${session.user} ${String(size).padStart(4, " ")} ${date} ${name}`;
    };

    let stdout = "";
    let stderr = "";
    let exitCode = 0;
    const sections: string[] = [];
    for (const p of paths) {
      const abs = vfs.resolve(session.cwd, p, session.home);
      const kind = vfs.stat(abs);
      if (kind === null) {
        stderr += `ls: cannot access '${p}': No such file or directory\n`;
        exitCode = 2;
      } else if (kind === "file") {
        sections.push(line(abs, p) + "\n");
      } else {
        const names = vfs.list(abs);
        const lines: string[] = [];
        if (all) {
          lines.push(line(abs, "."));
          lines.push(line(abs === "/" ? "/" : vfs.resolve(abs, "..", session.home), ".."));
        }
        for (const n of names) {
          if (!all && n.startsWith(".")) continue;
          lines.push(line(abs === "/" ? `/${n}` : `${abs}/${n}`, n));
        }
        const body = lines.map((l) => l + "\n").join("");
        sections.push(paths.length > 1 ? `${p}:\n${body}` : body);
      }
    }
    stdout = sections.join(paths.length > 1 ? "\n" : "");
    return { stdout, stderr: stderr.replace(/\n$/, ""), exitCode };
  },
};

const cd: Command = {
  name: "cd",
  summary: "Change de répertoire courant.",
  manual: "cd [chemin]\n\nChange le répertoire courant. Sans argument, retourne dans ton répertoire personnel (~).",
  run({ argv, session, host }) {
    const target = argv[1] ?? "~";
    const abs = host.vfs.resolve(session.cwd, target, session.home);
    const kind = host.vfs.stat(abs);
    if (kind === null) return { stdout: "", stderr: `bash: cd: ${target}: No such file or directory`, exitCode: 1 };
    if (kind === "file") return { stdout: "", stderr: `bash: cd: ${target}: Not a directory`, exitCode: 1 };
    session.cwd = abs;
    return { stdout: "", exitCode: 0 };
  },
};

const pwd: Command = {
  name: "pwd",
  summary: "Affiche le répertoire courant.",
  manual: "pwd\n\nAffiche le chemin absolu du répertoire courant.",
  run({ session }) {
    return { stdout: session.cwd + "\n", exitCode: 0 };
  },
};

function cat(ctx: CommandContext): CommandResult {
  const { argv, session, host, events, stdin } = ctx;
  const args = argv.slice(1);
  for (const a of args) {
    if (a.startsWith("-") && a.length > 1) return unsupportedOption("cat", a);
  }
  if (args.length === 0) return { stdout: stdin, exitCode: 0 };
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  for (const a of args) {
    const abs = host.vfs.resolve(session.cwd, a, session.home);
    try {
      stdout += host.vfs.read(abs);
      events.emit({ type: "file_read", host: host.ip, path: abs });
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      const reason = e.code === "EISDIR" ? "Is a directory" : "No such file or directory";
      stderr += `cat: ${a}: ${reason}\n`;
      exitCode = 1;
    }
  }
  return { stdout, stderr: stderr.replace(/\n$/, ""), exitCode };
}

const catCommand: Command = {
  name: "cat",
  summary: "Affiche le contenu de fichiers.",
  manual: "cat [fichier...]\n\nAffiche le contenu des fichiers (concaténés). Sans argument, relit l'entrée standard.",
  run: cat,
};

export const fsCommands: Command[] = [ls, cd, pwd, catCommand];
