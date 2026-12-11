import { FAMILIES } from "./families";
import { unsupportedOption } from "./fs";
import { checkBudget } from "./limits";
import { renderBuiltinHelp, renderManPage, wrap, type ManPage } from "./manpage";
import { BASH_BUILTINS } from "./system";
import type { CommandRegistry } from "./registry";
import { chargeText, TextOutput, textWorkNotice } from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";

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
  run(ctx) {
    const { session } = ctx;
    const args = ctx.argv.slice(1);
    if (args.length === 0) return { stdout: familyList(session.registry), exitCode: 0 };
    // Options en tête seulement, comme les commandes internes de bash (ensuite : des noms).
    let k = 0;
    for (; k < args.length && args[k].startsWith("-") && args[k] !== "-"; k++) {
      if (args[k] === "--") {
        k++;
        break;
      }
      return unsupportedOption("help", args[k]);
    }
    const out = new TextOutput(ctx, "help");
    const errors: string[] = [];
    for (const name of args.slice(k)) {
      checkBudget(ctx);
      if (out.done) break;
      const t = topic(session.registry, name);
      if (t && isShellBuiltin(session.registry, name)) {
        out.add(renderBuiltinHelp(t.name, t.summary, t.manual));
        continue;
      }
      let message = `bash: help: no help topics match \`${name}'.  Try \`help help' or \`man -k ${name}' or \`info ${name}'.`;
      if (t) message += `\n(CyberLab) ${name} est un programme, pas une commande interne du shell : tape « man ${name} ».`;
      errors.push(message);
      if (!chargeText(ctx, message.length)) break;
    }
    return out.result(errors, errors.length > 0 || out.stopped ? 1 : 0);
  },
};

/** Section du manuel où Debian range la page (8 : administration). */
const SECTION_8 = new Set(["ifconfig", "ip", "ss", "netstat", "ping", "sudo"]);

/** Minuscules sans accents, pour chercher « reseau » comme « réseau ». */
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Pages du registre et mots-clés, avec le texte où `man -k` cherche (nom et résumé, repliés une fois). */
interface Indexed {
  topics: Topic[];
  haystacks: string[];
  /** Taille totale des textes : le travail d'une recherche d'un mot. */
  chars: number;
}

const indexes = new WeakMap<CommandRegistry, Indexed>();

function indexOf(registry: CommandRegistry): Indexed {
  const names = registry.names();
  const cached = indexes.get(registry);
  if (cached && cached.topics.length === names.length + KEYWORD_TOPICS.length) return cached;
  const topics: Topic[] = [...names.map((n) => registry.get(n)!), ...KEYWORD_TOPICS].sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
  const haystacks = topics.map((t) => fold(`${t.name} ${t.summary}`));
  const index = { topics, haystacks, chars: haystacks.reduce((n, h) => n + h.length, 0) };
  indexes.set(registry, index);
  return index;
}

/** `man -k mot...` (apropos) : les commandes dont le nom ou le résumé contient l'un des mots. */
function apropos(ctx: CommandContext, words: string[]): CommandResult {
  if (words.length === 0) return { stdout: "", stderr: "apropos what?", exitCode: 1 };
  const { topics, haystacks, chars } = indexOf(ctx.session.registry);
  const found = new Set<number>();
  // Chaque mot distinct parcourt tous les résumés une fois : travail de la ligne compté.
  for (const w of new Set(words.map(fold))) {
    checkBudget(ctx);
    if (!chargeText(ctx, chars + w.length)) {
      return { stdout: "", stderr: textWorkNotice("man"), exitCode: 1 };
    }
    haystacks.forEach((h, k) => {
      if (h.includes(w)) found.add(k);
    });
  }
  if (found.size === 0) return { stdout: "", stderr: words.map((w) => `${w}: nothing appropriate.`).join("\n"), exitCode: 16 };
  const out = new TextOutput(ctx, "man");
  for (const k of [...found].sort((x, y) => x - y)) {
    const t = topics[k];
    const head = `${t.name} (${SECTION_8.has(t.name) ? 8 : 1})`.padEnd(20);
    if (!out.add(wrap(t.summary, `${head} - `, " ".repeat(23)).join("\n") + "\n")) break;
  }
  return out.result([]);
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
  run(ctx) {
    const { session } = ctx;
    // Comme man-db : options n'importe où avant `--` (`man ls -k` vaut `man -k ls`).
    let search = false;
    const names: string[] = [];
    const args = ctx.argv.slice(1);
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === "--") {
        names.push(...args.slice(k + 1));
        break;
      }
      if (a === "-k") search = true;
      else if (a.startsWith("-") && a !== "-") return unsupportedOption("man", a);
      else names.push(a);
    }
    if (search) return apropos(ctx, names);
    // `man 1 ls` : la section est acceptée et ignorée (toutes les pages sont des commandes).
    const wanted = names.length > 1 && /^[1-9]$/.test(names[0]) ? names.slice(1) : names;
    if (wanted.length === 0) {
      return { stdout: "", stderr: "What manual page do you want?\nFor example, try 'man man'.", exitCode: 1 };
    }
    const out = new TextOutput(ctx, "man");
    const errors: string[] = [];
    let first = true;
    for (const name of wanted) {
      checkBudget(ctx);
      if (out.done) break;
      const t = topic(session.registry, name);
      if (t) {
        out.add((first ? "" : "\n") + renderManPage(t.name, t.summary, t.manual));
        first = false;
      } else {
        errors.push(`No manual entry for ${name}`);
        if (!chargeText(ctx, name.length)) break;
      }
    }
    return out.result(errors, errors.length > 0 ? 16 : out.stopped ? 1 : 0);
  },
};

export const helpCommands: Command[] = [help, man];
