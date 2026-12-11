import { unsupportedOption } from "./fs";
import type { ManPage } from "./manpage";
import type { Command, CommandResult } from "./types";

/**
 * `bash`, `sh`, `source` et `.` : pages d'aide et formes non simulées.
 *
 * Le shell exécute lui-même les scripts (`bash fichier`, `sh fichier`, `bash -c texte`, `./fichier`,
 * `source fichier`, `. fichier`) : voir `src/engine/shell/executor.ts`. Ces commandes ne sont lancées ici
 * que pour les autres formes : `bash` seul (shell interactif imbriqué), une option, ou un script lancé
 * par un autre programme (`sudo bash f`, `xargs`, `find -exec`), qui ne sont pas simulés.
 */

const fail = (stderr: string, exitCode = 2): CommandResult => ({ stdout: "", stderr, exitCode });

/** `bash` seul depuis le terminal : un shell interactif imbriqué, non simulé. */
export const interactiveShell = (name: string) =>
  `(CyberLab) un ${name} interactif imbriqué n'est pas simulé : pour lancer un script, tape « ${name} fichier.sh ».`;

/** Script lancé par un autre programme (`sudo bash f`, `sudo ./f`, `xargs bash`…) : non simulé. */
export const indirectScript = (example: string) =>
  `(CyberLab) un script lancé par un autre programme (sudo, xargs, find -exec, env) n'est pas simulé : tape « ${example} » directement.`;

function shell(name: "bash" | "sh", summary: string, manual: ManPage): Command {
  return {
    name,
    summary,
    manual,
    run({ argv }) {
      const first = argv[1] === "--" ? argv[2] : argv[1];
      if (first === undefined) {
        return fail(interactiveShell(name));
      }
      // `bash -c texte` lancé par sudo, xargs, find -exec : un script lancé par un autre programme.
      if (first === "-c") return argv.length > 2 ? fail(indirectScript(`${name} -c …`), 126) : fail(`${name}: -c: option requires an argument`);
      if (argv[1] !== "--" && first.startsWith("-") && first !== "-") return unsupportedOption(name, first);
      return fail(indirectScript(`${name} fichier`), 126);
    },
  };
}

const BASH_MANUAL: ManPage = {
  synopsis: ["bash fichier [argument...]", "bash -c commandes [nom [argument...]]"],
  description: [
    "bash est le shell : c'est lui qui lit chaque ligne que tu tapes. « bash fichier » lui fait lire les commandes d'un fichier, une ligne après l'autre : c'est un script. Le script tourne dans un nouveau bash : ses variables, ses cd et son exit ne changent rien à ton terminal. Il ne voit que les variables exportées (export).",
    "« ./fichier » lance un script exécutable : il faut d'abord lui donner le droit d'exécution (chmod +x fichier), sinon bash répond « Permission denied ». La première ligne peut indiquer l'interpréteur : #!/bin/bash (ou #!/bin/sh).",
    "Dans le script, $0 est son nom, $1 à $9 les arguments, $# leur nombre, \"$@\" tous les arguments (chacun gardé entier), $* tous les arguments en une chaîne. exit n termine le script avec le code n. Les lignes qui commencent par # sont des commentaires ; une ligne finie par \\ continue sur la suivante ; une boucle for peut s'étaler sur plusieurs lignes.",
    "Une erreur est signalée avec la ligne du script : « ./verif.sh: line 3: … ». Écris tes scripts dans l'onglet Code d'une mission : un fichier .sh enregistré est copié dans ~/scripts sur ta machine.",
  ],
  options: [["-c commandes", "exécute le texte commandes comme un script ($0 vaut le nom donné ensuite)."]],
  examples: [
    ["bash scripts/verif.sh", "exécute le script, sans droit d'exécution nécessaire."],
    ["chmod +x scripts/verif.sh", "rend le script exécutable : « ./scripts/verif.sh 10.10.0.10 » le lance alors avec un argument ($1)."],
    ["bash -c 'echo $0 a reçu $1' test bonjour", "affiche « test a reçu bonjour »."],
  ],
  notSimulated:
    "if, while, until, case, les fonctions et read dans les scripts ; bash interactif imbriqué (bash seul) ; les options (-x, -e…) ; un script lancé par sudo, xargs ou find -exec ; $$ dans un script vaut le numéro du shell qui le lance. sh est ici le même shell que bash.",
  seeAlso: ["source", "chmod", "for", "test"],
};

const SH_MANUAL: ManPage = {
  synopsis: ["sh fichier [argument...]", "sh -c commandes [nom [argument...]]"],
  description: [
    "sh exécute un script comme bash (dans CyberLab, sh est le même shell que bash). Un script qui commence par #!/bin/sh est lancé ainsi par « ./fichier ».",
  ],
  options: [["-c commandes", "exécute le texte commandes comme un script."]],
  examples: [["sh scripts/verif.sh", "exécute le script."]],
  notSimulated: "les différences de dash (le sh de Debian) avec bash, sh interactif, les options.",
  seeAlso: ["bash", "source"],
};

const SOURCE_MANUAL = (name: "source" | "."): ManPage => ({
  synopsis: [`${name} fichier [argument...]`],
  description: [
    `${name} lit et exécute les commandes du fichier dans le shell courant, comme si tu les tapais : contrairement à « bash fichier », les variables définies et les cd faits par le fichier restent après. Un exit dans le fichier ferme le shell courant (ta session ssh ou su).`,
    "Avec des arguments, ils deviennent $1, $2… pendant la lecture du fichier. Le droit d'exécution n'est pas nécessaire, seulement le droit de lecture.",
  ],
  examples: [
    [`${name} scripts/variables.sh`, "définit dans ton shell les variables du fichier."],
    [`${name} scripts/variables.sh && echo $CIBLE`, "affiche une variable définie par le fichier."],
  ],
  notSimulated: "la recherche du fichier dans PATH, return.",
  seeAlso: name === "source" ? ["bash", "export"] : ["source", "bash", "export"],
});

/** `source` et `.` lancés hors du shell (`--help` seulement : sudo, xargs et find -exec ne les trouvent pas). */
function sourceCommand(name: "source" | "."): Command {
  return {
    name,
    summary: name === "source" ? "Exécute les commandes d'un fichier dans le shell courant." : "Comme source.",
    manual: SOURCE_MANUAL(name),
    run: () => fail(`bash: ${name}: filename argument required\n${name}: usage: ${name} filename [arguments]`),
  };
}

export const bashCommands: Command[] = [
  shell("bash", "Exécute un script (fichier de commandes du shell).", BASH_MANUAL),
  shell("sh", "Exécute un script, comme bash.", SH_MANUAL),
  sourceCommand("source"),
  sourceCommand("."),
];
