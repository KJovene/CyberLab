import { FAMILIES } from "./families";
import { unsupportedOption } from "./fs";
import { renderBuiltinHelp, renderManPage, wrap, type ManPage } from "./manpage";
import { BASH_BUILTINS } from "./system";
import type { CommandRegistry } from "./registry";
import type { Command } from "./types";

/** Page d'un mot-clé du shell simulé (`for`) : il n'est pas une commande du registre. */
interface Topic {
  name: string;
  summary: string;
  manual: ManPage;
}

const forKeyword: Topic = {
  name: "for",
  summary: "Répète des commandes pour chaque mot d'une liste (boucle).",
  manual: {
    synopsis: ["for nom in mot...; do commandes; done"],
    description: [
      "for est un mot-clé du shell : il donne tour à tour à la variable nom chaque mot de la liste, et lance les commandes entre do et done à chaque fois. Dans les commandes, $nom vaut le mot en cours.",
      "La liste peut venir d'un motif (*.log), d'une suite ({1..5}, $(seq 1 5)) ou de la sortie d'une commande ($(cat ips.txt)). Sans « in mot... », for parcourt les arguments du script ($@).",
      "Une boucle peut s'écrire sur une seule ligne : les ; séparent la liste, do et done.",
    ],
    examples: [
      ["for i in 1 2 3; do echo tour $i; done", "affiche tour 1, tour 2, tour 3."],
      ["for f in *.txt; do wc -l $f; done", "compte les lignes de chaque fichier .txt du dossier."],
      ["for ip in $(seq 1 5); do echo 10.10.0.$ip; done", "fabrique une liste d'adresses à tester."],
    ],
    notSimulated: "while, until, if, case, select et la forme for (( i=0; i<5; i++ )).",
    seeAlso: ["seq", "test", "xargs"],
  },
};

/** Mots-clés du shell qui ont une page (`man for`, `help for`). */
export const KEYWORD_TOPICS: Topic[] = [forKeyword];

const keyword = (name: string) => KEYWORD_TOPICS.find((t) => t.name === name);

/** Page d'une commande du registre ou d'un mot-clé. */
function topic(registry: CommandRegistry, name: string): Topic | undefined {
  return registry.get(name) ?? keyword(name);
}

/** Commande interne du shell (`cd`, `export`…) ou mot-clé simulé : `help nom` l'explique. */
export function isShellBuiltin(registry: CommandRegistry, name: string): boolean {
  return (BASH_BUILTINS.has(name) && registry.get(name) !== undefined) || keyword(name) !== undefined;
}

/** Liste de `help` : les commandes de chaque famille, avec leur résumé. */
function familyList(registry: CommandRegistry): string {
  const out = [
    "Commandes de CyberLab, par famille.",
    "Tape « man <commande> » pour le détail d'une commande, « man -k mot » pour chercher une commande, « help <commande interne> » pour l'aide d'une commande du shell (help cd).",
  ].flatMap((p) => wrap(p, ""));
  for (const family of FAMILIES) {
    const entries = family.names.map((n) => topic(registry, n)).filter((t): t is Topic => t !== undefined);
    if (entries.length === 0) continue;
    const width = Math.max(...entries.map((t) => t.name.length));
    out.push("", `${family.title} :`);
    for (const t of entries) out.push(...wrap(t.summary, `  ${t.name.padEnd(width)}  `, " ".repeat(width + 4)));
  }
  return out.join("\n") + "\n";
}

const help: Command = {
  name: "help",
  summary: "Liste les commandes par famille, ou explique une commande interne du shell.",
  manual: {
    synopsis: ["help", "help commande-interne..."],
    description: [
      "Sans argument, help liste toutes les commandes de CyberLab, rangées par famille (fichiers, texte, droits, processus, réseau, shell, missions), avec une courte description.",
      "Avec un nom, help explique une commande interne du shell (cd, export, history, for…), comme le help de bash. Pour un programme (ls, grep, nmap…), utilise man.",
    ],
    examples: [
      ["help", "toutes les commandes, par famille."],
      ["help cd", "l'aide courte de la commande interne cd."],
      ["help for", "comment écrire une boucle for."],
    ],
    notSimulated: "les options -d, -m et -s, et les motifs (help c*).",
    seeAlso: ["man", "type"],
  },
  run({ argv, session }) {
    const args = argv.slice(1);
    if (args.length === 0) return { stdout: familyList(session.registry), exitCode: 0 };
    const option = args.find((a) => a.startsWith("-") && a !== "-" && a !== "--");
    if (option !== undefined) return unsupportedOption("help", option);
    let stdout = "";
    const errors: string[] = [];
    for (const name of args.filter((a) => a !== "--")) {
      const t = topic(session.registry, name);
      if (t && isShellBuiltin(session.registry, name)) {
        stdout += renderBuiltinHelp(t.name, t.summary, t.manual);
        continue;
      }
      let message = `bash: help: no help topics match \`${name}'.  Try \`help help' or \`man -k ${name}' or \`info ${name}'.`;
      if (t) message += `\n(CyberLab) ${name} est un programme, pas une commande interne du shell : tape « man ${name} ».`;
      errors.push(message);
    }
    return { stdout, stderr: errors.join("\n"), exitCode: errors.length > 0 ? 1 : 0 };
  },
};

/** Section du manuel où Debian range la page (8 : administration). */
const SECTION_8 = new Set(["ifconfig", "ip", "ss", "netstat", "ping", "sudo"]);

/** Minuscules sans accents, pour chercher « reseau » comme « réseau ». */
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** `man -k mot...` (apropos) : les commandes dont le nom ou le résumé contient l'un des mots. */
function apropos(registry: CommandRegistry, words: string[]): { stdout: string; stderr?: string; exitCode: number } {
  if (words.length === 0) return { stdout: "", stderr: "apropos what?", exitCode: 1 };
  const all: Topic[] = [...registry.names().map((n) => registry.get(n)!), ...KEYWORD_TOPICS];
  const found = all
    .filter((t) => words.some((w) => fold(`${t.name} ${t.summary}`).includes(fold(w))))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (found.length === 0) return { stdout: "", stderr: words.map((w) => `${w}: nothing appropriate.`).join("\n"), exitCode: 16 };
  const lines = found.map((t) => {
    const head = `${t.name} (${SECTION_8.has(t.name) ? 8 : 1})`.padEnd(20);
    return wrap(t.summary, `${head} - `, " ".repeat(23)).join("\n");
  });
  return { stdout: lines.join("\n") + "\n", exitCode: 0 };
}

const man: Command = {
  name: "man",
  summary: "Affiche la page de manuel d'une commande, en français.",
  manual: {
    synopsis: ["man commande...", "man -k mot..."],
    description: [
      "man affiche la page de manuel d'une commande : son rôle (NOM, DESCRIPTION), sa forme (SYNOPSIS), les options que CyberLab simule (OPTIONS) et des exemples à essayer (EXEMPLES). Les options d'une vraie distribution que CyberLab ne simule pas sont signalées par « Non simulé dans CyberLab ».",
      "Dans le synopsis, ce qui est entre crochets [ ] est facultatif ; « ... » veut dire « un ou plusieurs ». La page s'affiche en entier : fais défiler le terminal.",
      "Tu ne connais pas le nom de la commande ? man -k cherche un mot dans le nom et la description de toutes les commandes. « help » les liste par famille, et « commande --help » rappelle sa forme en une ligne.",
    ],
    options: [["-k", "cherche des commandes dont le nom ou la description contient l'un des mots (comme apropos)."]],
    examples: [
      ["man nmap", "la page de nmap, le scanner de ports."],
      ["man -k fichier", "toutes les commandes qui parlent de fichiers."],
      ["man -k réseau", "les commandes du réseau (les accents sont facultatifs)."],
    ],
    notSimulated: "les sections numérotées (man 5 passwd), -f (whatis), la pagination et la recherche dans la page.",
    seeAlso: ["help"],
  },
  run({ argv, session }) {
    const args = argv.slice(1);
    if (args[0] === "-k") return apropos(session.registry, args.slice(1));
    const option = args.find((a) => a.startsWith("-") && a !== "-");
    if (option !== undefined) return unsupportedOption("man", option);
    // `man 1 ls` : la section est acceptée et ignorée (toutes les pages sont des commandes).
    const names = args.length > 1 && /^[1-9]$/.test(args[0]) ? args.slice(1) : args;
    if (names.length === 0) {
      return { stdout: "", stderr: "What manual page do you want?\nFor example, try 'man man'.", exitCode: 1 };
    }
    const pages: string[] = [];
    const errors: string[] = [];
    for (const name of names) {
      const t = topic(session.registry, name);
      if (t) pages.push(renderManPage(t.name, t.summary, t.manual));
      else errors.push(`No manual entry for ${name}`);
    }
    return { stdout: pages.join("\n"), stderr: errors.join("\n"), exitCode: errors.length > 0 ? 16 : 0 };
  },
};

export const helpCommands: Command[] = [help, man];
