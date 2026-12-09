import type { ScriptLang } from "@/engine/game/runActions";
import type { ShellSession } from "@/engine/shell/session";
import { parseLine } from "@/engine/shell/parser";

/**
 * Lignes du terminal de mission prises en charge par l'interface, avant le moteur :
 * - « python|python3|node <fichier> » (commande seule, un fichier) : exécute un script de la bibliothèque ;
 * - « ls <chemin sous ~/scripts> » : liste la bibliothèque.
 *
 * `~/scripts` est une vue de la bibliothèque du joueur, en lecture seule et pour l'affichage seulement :
 * rien n'est écrit dans le système de fichiers simulé et ces lignes ne sont pas journalisées comme des
 * commandes (seule l'exécution d'un script l'est, par son action `script`). Le rejeu d'une partie ne
 * dépend donc jamais du contenu de la bibliothèque. Toutes les autres formes vont au moteur.
 */

type Shell = Pick<ShellSession, "cwd" | "home" | "world" | "currentHost">;

export type ScriptLine =
  | {
      kind: "run";
      /** Commande tapée (`python`, `python3` ou `node`). */
      command: string;
      lang: ScriptLang;
      /** Chemin dans la bibliothèque, ou `null` si le fichier est hors de `~/scripts`. */
      path: string | null;
      /** Chemin absolu affiché par les messages d'erreur. */
      abs: string;
    }
  | { kind: "ls"; option?: string; targets: { arg: string; dir: string }[] };

const RUNNERS: Record<string, ScriptLang> = { python: "python", python3: "python", node: "js" };

export const scriptsDir = (home: string) => `${home}/scripts`;

const isOption = (arg: string) => arg.startsWith("-") && arg.length > 1;

/** Ligne prise en charge par l'interface, ou `null` (le moteur l'exécute). */
export function parseScriptLine(line: string, shell: Shell): ScriptLine | null {
  if (line.trim() === "") return null;
  // Connecté à une autre machine (ssh) : la bibliothèque n'y est pas, le moteur répond.
  if (shell.currentHost !== shell.world.attacker) return null;
  const parsed = parseLine(line);
  if (!parsed.ok || parsed.pipeline.length !== 1 || parsed.redirect) return null;
  const argv = parsed.pipeline[0];
  const dir = scriptsDir(shell.home);
  const vfs = shell.world.attacker.vfs;
  const inside = (abs: string) => abs === dir || abs.startsWith(`${dir}/`);

  const lang = Object.hasOwn(RUNNERS, argv[0]) ? RUNNERS[argv[0]] : undefined;
  if (lang) {
    if (argv.length !== 2 || argv[1].startsWith("-")) return null;
    const arg = argv[1];
    // Relatif : dans la bibliothèque, quel que soit le dossier courant ; sinon résolu comme par le shell.
    const abs = arg.startsWith("/") || arg.startsWith("~") ? vfs.resolve(shell.cwd, arg, shell.home) : vfs.resolve(dir, arg, shell.home);
    const path = abs.startsWith(`${dir}/`) ? abs.slice(dir.length + 1) : null;
    return { kind: "run", command: argv[0], lang, path, abs };
  }

  if (argv[0] === "ls") {
    const args = argv.slice(1);
    const paths = args.filter((a) => !isOption(a));
    if (paths.length === 0) return null;
    const targets = paths.map((arg) => ({ arg, abs: vfs.resolve(shell.cwd, arg, shell.home) }));
    if (!targets.every((t) => inside(t.abs))) return null;
    const option = args.find(isOption);
    return {
      kind: "ls",
      ...(option !== undefined ? { option } : {}),
      targets: targets.map(({ arg, abs }) => ({ arg, dir: abs === dir ? "" : abs.slice(dir.length + 1) })),
    };
  }
  return null;
}

type Output = { stdout: string; stderr: string; exitCode: number };

/** `ls` sur la bibliothèque : même présentation que le `ls` du moteur (un nom par ligne). */
export function listScripts(files: readonly { path: string }[], line: { option?: string; targets: { arg: string; dir: string }[] }): Output {
  if (line.option !== undefined) {
    return {
      stdout: "",
      stderr: `ls: option '${line.option}' non simulée pour ~/scripts dans CyberLab (vue de ta bibliothèque : tape « ls ~/scripts »).`,
      exitCode: 2,
    };
  }
  const sections: string[] = [];
  const errors: string[] = [];
  for (const { arg, dir } of line.targets) {
    const prefix = dir === "" ? "" : `${dir}/`;
    const children = new Set<string>();
    for (const f of files) if (f.path.startsWith(prefix)) children.add(f.path.slice(prefix.length).split("/")[0]);
    if (dir !== "" && files.some((f) => f.path === dir)) {
      sections.push(`${arg}\n`);
    } else if (dir === "" || children.size > 0) {
      const body = [...children].sort().map((n) => `${n}\n`).join("");
      sections.push(line.targets.length > 1 ? `${arg}:\n${body}` : body);
    } else {
      errors.push(`ls: cannot access '${arg}': No such file or directory`);
    }
  }
  return {
    stdout: sections.join(line.targets.length > 1 ? "\n" : ""),
    stderr: errors.join("\n"),
    exitCode: errors.length > 0 ? 2 : 0,
  };
}

/** Fichier introuvable, comme le vrai interpréteur (`python` : code 2 ; `node` : code 1). */
export function notFound(command: string, abs: string): { stderr: string; exitCode: number } {
  if (command === "node") {
    return {
      stderr: [
        "node:internal/modules/cjs/loader:1228",
        "  throw err;",
        "  ^",
        "",
        `Error: Cannot find module '${abs}'`,
        "    at Module._resolveFilename (node:internal/modules/cjs/loader:1225:15) {",
        "  code: 'MODULE_NOT_FOUND',",
        "  requireStack: []",
        "}",
        "",
        "Node.js v20.18.1",
      ].join("\n"),
      exitCode: 1,
    };
  }
  return { stderr: `${command}: can't open file '${abs}': [Errno 2] No such file or directory`, exitCode: 2 };
}

/** Fichier de l'autre langage : la bonne commande est indiquée. */
export function wrongLanguage(command: string, arg: string): { stderr: string; exitCode: number } {
  const python = command !== "node";
  return {
    stderr: python
      ? `(CyberLab) ${command} exécute les fichiers .py : pour un fichier JavaScript, tape « node ${arg} ».`
      : `(CyberLab) node exécute les fichiers .js : pour un fichier Python, tape « python ${arg} ».`,
    exitCode: 2,
  };
}
