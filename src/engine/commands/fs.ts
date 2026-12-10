import { VfsError } from "../world/vfs";
import { checkBudget, INPUT_LIMIT_NOTICE, MAX_FILE_ARGS, MAX_INPUT, MAX_OUTPUT, tooManyArgs } from "./limits";
import type { Command, CommandContext, CommandResult } from "./types";

export function unsupportedOption(tool: string, opt: string): CommandResult {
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
    [
      "ls [-l] [-a] [chemin...]",
      "",
      "À quoi ça sert : lister les fichiers et dossiers d'un répertoire, pour savoir ce qu'il contient.",
      "",
      "Options courantes :",
      "  -l  format détaillé (droits, propriétaire, taille, date)",
      "      Exemple : ls -l notes",
      "  -a  montre aussi les fichiers cachés (ceux qui commencent par un point)",
      "      Exemple : ls -a",
      "  -la les deux ensemble",
      "      Exemple : ls -la /home/recrue",
      "",
      "Sans chemin, ls liste le répertoire courant.",
    ].join("\n"),
  run(ctx) {
    const { argv, session, host, world } = ctx;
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
    if (paths.length > MAX_FILE_ARGS) return tooManyArgs("ls");
    if (paths.length === 0) paths.push(".");

    const vfs = host.vfs;
    const date = formatDate(world.clock());
    const encoder = new TextEncoder();
    // Blocs de 1 Kio comme `ls -l` (allocation par blocs de 4 Kio, 4 par dossier) ; déterministe.
    let blocks = 0;
    const line = (abs: string, name: string): string => {
      if (!long) return name;
      if (vfs.stat(abs) === "dir") {
        blocks += 4;
        return `drwxr-xr-x 2 ${session.user} ${session.user} 4096 ${date} ${name}`;
      }
      const size = encoder.encode(vfs.read(abs)).length;
      blocks += Math.ceil(size / 4096) * 4;
      return `-rw-r--r-- 1 ${session.user} ${session.user} ${String(size).padStart(4, " ")} ${date} ${name}`;
    };

    let stdout = "";
    let stderr = "";
    let exitCode = 0;
    const sections: string[] = [];
    let produced = 0;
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
        blocks = 0;
        if (all) {
          lines.push(line(abs, "."));
          lines.push(line(abs === "/" ? "/" : vfs.resolve(abs, "..", session.home), ".."));
        }
        let size = 0;
        for (const n of names) {
          if (!all && n.startsWith(".")) continue;
          const l = line(abs === "/" ? `/${n}` : `${abs}/${n}`, n);
          lines.push(l);
          size += l.length + 1;
          if (size > MAX_OUTPUT) break; // la sortie sera tronquée de toute façon
        }
        const body = (long ? [`total ${blocks}`, ...lines] : lines).map((l) => l + "\n").join("");
        sections.push(paths.length > 1 ? `${p}:\n${body}` : body);
        produced += body.length;
      }
      checkBudget(ctx);
      if (produced > MAX_OUTPUT) break;
    }
    stdout = sections.join(paths.length > 1 ? "\n" : "");
    return { stdout, stderr: stderr.replace(/\n$/, ""), exitCode };
  },
};

const cd: Command = {
  name: "cd",
  summary: "Change de répertoire courant.",
  manual: [
      "cd [chemin]",
      "",
      "À quoi ça sert : se déplacer dans l'arborescence de fichiers.",
      "",
      "Exemples :",
      "  cd notes   entre dans le dossier « notes »",
      "  cd ..      remonte d'un dossier",
      "  cd /etc    va à un chemin absolu",
      "  cd         sans argument, retourne dans ton dossier personnel (~)",
      "",
      "Tape « pwd » pour savoir où tu es.",
    ].join("\n"),
  run({ argv, session, host, subshell }) {
    if (argv.length > 2) return { stdout: "", stderr: "bash: cd: too many arguments", exitCode: 1 };
    const target = argv[1] ?? "~";
    const abs = host.vfs.resolve(session.cwd, target, session.home);
    const kind = host.vfs.stat(abs);
    if (kind === null) return { stdout: "", stderr: `bash: cd: ${target}: No such file or directory`, exitCode: 1 };
    if (kind === "file") return { stdout: "", stderr: `bash: cd: ${target}: Not a directory`, exitCode: 1 };
    // Dans un tube, cd s'exécute dans un sous-shell : le dossier du shell ne change pas.
    if (!subshell) session.cwd = abs;
    return { stdout: "", exitCode: 0 };
  },
};

const pwd: Command = {
  name: "pwd",
  summary: "Affiche le répertoire courant.",
  manual: [
      "pwd",
      "",
      "À quoi ça sert : afficher le chemin complet du dossier dans lequel tu te trouves.",
      "",
      "Exemple : pwd   affiche /home/recrue si tu es dans ton dossier personnel.",
      "pwd ne prend aucune option dans CyberLab.",
    ].join("\n"),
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
  if (args.length > MAX_FILE_ARGS) return tooManyArgs("cat");
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  for (const a of args) {
    checkBudget(ctx);
    if (stdout.length >= MAX_INPUT) {
      stderr += INPUT_LIMIT_NOTICE + "\n";
      break;
    }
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
  manual: [
      "cat [fichier...]",
      "",
      "À quoi ça sert : afficher le contenu d'un ou plusieurs fichiers texte.",
      "",
      "Exemples :",
      "  cat mission.txt            affiche le fichier",
      "  cat a.txt b.txt            affiche les deux à la suite",
      "  cat notes/todo.txt | grep scan   envoie le contenu à une autre commande",
      "",
      "Sans argument, cat relit ce qu'on lui envoie par un pipe (|).",
      "cat ne prend aucune option dans CyberLab.",
    ].join("\n"),
  run: cat,
};

export const fsCommands: Command[] = [ls, cd, pwd, catCommand];
