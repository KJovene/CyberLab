import { isBashScriptPath, type ScriptLang } from "@/engine/game/runActions";
import type { ShellSession } from "@/engine/shell/session";
import { simpleCommandArgv } from "@/engine/shell/parser";
import type { Cred } from "@/engine/world/perm";
import { VfsError, type Vfs } from "@/engine/world/vfs";

/**
 * Lignes du terminal de mission prises en charge par l'interface, avant le moteur :
 * - « python|python3|node <fichier> » (commande seule, un fichier) : exécute un script de la bibliothèque ;
 * - « ls <chemin sous ~/scripts> » (sans option, ou avec une option tant que ~/scripts n'existe pas dans
 *   la machine) : liste la bibliothèque Python/JS et les fichiers de ~/scripts de la machine.
 *
 * Pour `ls`, `~/scripts` est une vue en lecture seule, pour l'affichage seulement : les scripts Python et
 * JavaScript de la bibliothèque n'existent pas dans le système de fichiers simulé, et ces lignes ne sont
 * pas journalisées comme des commandes (seule l'exécution d'un script l'est, par son action `script`). Les
 * scripts bash, eux, y sont copiés par l'onglet Code (action `file-write`) : ce sont de vrais fichiers de
 * la machine, que `ls -l`, `cat`, `chmod`, `./script.sh` voient. Le rejeu d'une partie ne dépend donc
 * jamais du contenu de la bibliothèque. Toutes les autres formes vont au moteur.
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
  const argv = simpleCommandArgv(line);
  if (argv === null) return null;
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
    // Scripts bash copiés dans la machine : `ls -l ~/scripts` montre leurs vrais droits (le moteur répond).
    if (option !== undefined && vfs.stat(dir)?.kind === "dir") return null;
    return {
      kind: "ls",
      ...(option !== undefined ? { option } : {}),
      targets: targets.map(({ arg, abs }) => ({ arg, dir: abs === dir ? "" : abs.slice(dir.length + 1) })),
    };
  }
  return null;
}

type Output = { stdout: string; stderr: string; exitCode: number };

/**
 * Ligne qui lance un script bash de ~/scripts absent de la machine (`bash f`, `sh f`, `source f`, `. f`,
 * `./f`, commande seule) : son chemin dans la bibliothèque, à copier avant d'exécuter la ligne. Sinon `null`.
 */
export function launchedScript(line: string, shell: Shell): string | null {
  if (line.includes("!") || shell.currentHost !== shell.world.attacker) return null;
  const argv = simpleCommandArgv(line);
  if (argv === null) return null;
  const target = ["bash", "sh", "source", "."].includes(argv[0]) ? argv[1] : argv[0].includes("/") ? argv[0] : undefined;
  if (target === undefined || target.startsWith("-")) return null;
  const vfs = shell.world.attacker.vfs;
  const dir = scriptsDir(shell.home);
  const abs = vfs.resolve(shell.cwd, target, shell.home);
  if (!abs.startsWith(`${dir}/`)) return null;
  const path = abs.slice(dir.length + 1);
  if (!isBashScriptPath(path)) return null;
  try {
    if (vfs.lstat(abs) !== null) return null;
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    return null;
  }
  return path;
}

/** Entrées de ~/scripts dans la machine (au plus `MAX_WORLD_ENTRIES`). */
const MAX_WORLD_ENTRIES = 1000;

/**
 * Fichiers et dossiers sous `dir` dans la machine du joueur (chemins relatifs, ordre alphabétique), vus
 * avec son identité ; un dossier illisible n'est pas parcouru. Aucun événement (affichage seulement).
 */
export function worldScripts(vfs: Vfs, dir: string, cred: Cred): { path: string; dir: boolean }[] {
  const out: { path: string; dir: boolean }[] = [];
  const walk = (abs: string, rel: string) => {
    let names: string[];
    try {
      if (vfs.stat(abs, cred)?.kind !== "dir") return;
      names = vfs.list(abs, cred);
    } catch (e) {
      if (e instanceof VfsError) return;
      throw e;
    }
    for (const name of names) {
      if (out.length >= MAX_WORLD_ENTRIES) return;
      const path = rel === "" ? name : `${rel}/${name}`;
      const isDir = vfs.lstat(`${abs}/${name}`, cred)?.kind === "dir";
      out.push({ path, dir: isDir });
      if (isDir) walk(`${abs}/${name}`, path);
    }
  };
  walk(dir, "");
  return out;
}

/**
 * `ls` sur ~/scripts : même présentation que le `ls` du moteur (un nom par ligne). `files` : fichiers de
 * la bibliothèque et entrées de la machine (`dir` : dossier, éventuellement vide).
 */
export function listScripts(
  files: readonly { path: string; dir?: boolean }[],
  line: { option?: string; targets: { arg: string; dir: string }[] },
): Output {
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
    if (dir !== "" && files.some((f) => f.path === dir && f.dir !== true)) {
      sections.push(`${arg}\n`);
    } else if (dir === "" || children.size > 0 || files.some((f) => f.path === dir)) {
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

/** Fichier de l'autre langage : la bonne commande est indiquée (`arg` : chemin dans ~/scripts). */
export function wrongLanguage(command: string, arg: string): { stderr: string; exitCode: number } {
  const python = command !== "node";
  if (arg.endsWith(".sh")) {
    return {
      stderr: `(CyberLab) ${command} exécute les fichiers ${python ? ".py" : ".js"} : pour un script bash, tape « bash ~/scripts/${arg} ».`,
      exitCode: 2,
    };
  }
  return {
    stderr: python
      ? `(CyberLab) ${command} exécute les fichiers .py : pour un fichier JavaScript, tape « node ${arg} ».`
      : `(CyberLab) node exécute les fichiers .js : pour un fichier Python, tape « python ${arg} ».`,
    exitCode: 2,
  };
}
