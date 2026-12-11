import { unsupportedOption } from "./fs";
import { aloneOnLine } from "./limits";
import type { ManPage } from "./manpage";
import type { Command, CommandResult } from "./types";

/**
 * `python` / `python3` / `node` : aide (`help`, `man`) et formes non simulées.
 *
 * Pendant une mission, l'interface prend en charge elle-même « python <fichier> » et « node <fichier> »
 * (commande seule, un fichier de la bibliothèque) : le script s'exécute dans le navigateur et son action
 * `script` est journalisée. Le moteur ne voit que les autres formes (sans fichier, option, arguments,
 * tube ou redirection), qu'il refuse avec une explication. Rien n'exécute de code ici.
 */

const fail = (stderr: string): CommandResult => ({ stdout: "", stderr, exitCode: 2 });

function scriptCommand(name: string, lang: "python" | "js", summary: string, manual: ManPage): Command {
  const ext = lang === "python" ? "py" : "js";
  return {
    name,
    summary,
    manual,
    // `python fichier` seul sur sa ligne est lancé par l'interface ; ici, toujours refusé (rien ne démarre).
    opensShell: () => true,
    interfaceOnly: true,
    run({ argv, host, world }) {
      const args = argv.slice(1);
      if (host !== world.attacker) {
        return fail(
          `(CyberLab) tes scripts s'exécutent sur ta machine (kali) : tape « exit » pour y revenir, puis relance « ${name} … ».`,
        );
      }
      if (args.length === 0) {
        return fail(
          `(CyberLab) l'interpréteur interactif de ${name} n'est pas simulé : écris ton script dans l'onglet Code, puis lance « ${name} <fichier> » (par exemple : ${name} exemples/mon_script.${ext}).`,
        );
      }
      const option = args.find((a) => a.startsWith("-") && a !== "-");
      if (option !== undefined) return unsupportedOption(name, option);
      if (args.length > 1) {
        return fail(
          `(CyberLab) les arguments passés au script ne sont pas simulés : lance « ${name} ${args[0]} » seul et écris les valeurs (adresse, port…) dans le script.`,
        );
      }
      // Fichier seul, mais dans une liste, un tube ou avec une redirection : l'interface ne lance que la commande seule.
      return fail(aloneOnLine(name, `${name} ${args[0]}`));
    },
  };
}

const PYTHON_MANUAL = (name: string): ManPage => ({
  synopsis: [`${name} fichier`],
  description: [
    `${name} exécute un script Python de ta bibliothèque pendant la mission. Pour l'écrire, ouvre l'onglet Code, choisis un fichier ou crée-en un (par exemple outils/scan.py) : il est enregistré automatiquement dans ta bibliothèque, rangée dans ~/scripts.`,
    "Pour le lancer : bouton « Exécuter » de l'onglet Code, ou ce terminal. La sortie du script s'affiche ici ; Ctrl+C l'arrête ; la saisie (input()) se tape dans le terminal quand le script la demande. ls ~/scripts liste ta bibliothèque.",
    "Pas de réseau en Python pour l'instant : pour envoyer des requêtes au réseau de la mission, écris le script en JavaScript avec fetch (man node).",
  ],
  notSimulated: "l'interpréteur interactif (python seul), les options, les arguments passés au script, | et > (la commande se lance seule sur sa ligne).",
  examples: [
    [`${name} exemples/bonjour.py`, "lance un script de ta bibliothèque."],
    [`${name} ~/scripts/exemples/bonjour.py`, "la même chose, avec le chemin complet."],
  ],
  seeAlso: [name === "python" ? "python3" : "python", "node"],
});

const NODE_MANUAL: ManPage = {
  synopsis: ["node fichier"],
  description: [
    "node exécute un script JavaScript de ta bibliothèque pendant la mission. C'est un Node simulé par CyberLab : il connaît console.log (affichage) et fetch (requêtes HTTP vers le réseau simulé de la mission, jamais vers Internet).",
    "Pour l'écrire, ouvre l'onglet Code et choisis un fichier .js ou crée-en un, par exemple : const r = await fetch(\"http://10.10.0.10/\"); console.log(r.status); Pour le lancer : bouton « Exécuter » de l'onglet Code, ou ce terminal. Ctrl+C arrête le script.",
    "Chaque requête du script compte comme si tu l'avais faite toi-même : elle peut valider un objectif.",
  ],
  notSimulated: "require et les modules de Node, l'interpréteur interactif, les options, les arguments, | et > (la commande se lance seule sur sa ligne).",
  examples: [
    ["node exemples/requete_http.js", "lance un script de ta bibliothèque."],
    ["ls ~/scripts", "liste ta bibliothèque de scripts."],
  ],
  seeAlso: ["python", "curl"],
};

export const scriptCommands: Command[] = [
  scriptCommand("python", "python", "Exécute un script Python de ta bibliothèque (onglet Code).", PYTHON_MANUAL("python")),
  scriptCommand("python3", "python", "Comme python.", PYTHON_MANUAL("python3")),
  scriptCommand("node", "js", "Exécute un script JavaScript de ta bibliothèque (fetch vers le réseau simulé).", NODE_MANUAL),
];
