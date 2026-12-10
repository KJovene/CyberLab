import { unsupportedOption } from "./fs";
import { aloneOnLine } from "./limits";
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

function scriptCommand(name: string, lang: "python" | "js", summary: string, manual: string): Command {
  const ext = lang === "python" ? "py" : "js";
  return {
    name,
    summary,
    manual,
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

const PYTHON_MANUAL = (name: string) =>
  [
    `${name} <fichier>`,
    "",
    "À quoi ça sert : exécuter un script Python de ta bibliothèque pendant la mission.",
    "",
    "Écrire un script : ouvre l'onglet Code, choisis un fichier ou crée-en un (« Nouveau fichier »,",
    "par exemple outils/scan.py). Il est enregistré automatiquement dans ta bibliothèque.",
    "Le lancer : bouton « Exécuter » de l'onglet Code, ou dans ce terminal :",
    `  ${name} exemples/bonjour.py          chemin dans ta bibliothèque`,
    `  ${name} ~/scripts/exemples/bonjour.py  la même chose (ta bibliothèque est dans ~/scripts)`,
    "« ls ~/scripts » liste ta bibliothèque. La sortie du script s'affiche ici ; Ctrl+C l'arrête.",
    "",
    "Limites dans CyberLab :",
    "  - pas de réseau en Python pour l'instant : pour envoyer des requêtes au réseau de la mission,",
    "    écris le script en JavaScript avec fetch (voir « man node »).",
    "  - pas d'options ni d'arguments, pas de | ni de > : la commande se lance seule.",
    "  - la saisie (input()) se tape dans le terminal quand le script la demande.",
  ].join("\n");

const NODE_MANUAL = [
  "node <fichier>",
  "",
  "À quoi ça sert : exécuter un script JavaScript de ta bibliothèque pendant la mission.",
  "C'est un Node simulé par CyberLab : il connaît console.log (affichage) et fetch (requêtes HTTP",
  "vers le réseau simulé de la mission, jamais vers Internet). Pas de require ni de modules Node.",
  "",
  "Écrire un script : ouvre l'onglet Code, choisis un fichier .js ou crée-en un. Exemple :",
  "  const reponse = await fetch(\"http://10.10.0.10/\");",
  "  console.log(\"Statut :\", reponse.status);",
  "",
  "Le lancer : bouton « Exécuter » de l'onglet Code, ou dans ce terminal :",
  "  node exemples/requete_http.js",
  "  node ~/scripts/exemples/requete_http.js",
  "« ls ~/scripts » liste ta bibliothèque. Ctrl+C arrête le script.",
  "Chaque requête du script compte comme si tu l'avais faite toi-même : elle peut valider un objectif.",
  "Pas d'options ni d'arguments, pas de | ni de > : la commande se lance seule.",
].join("\n");

export const scriptCommands: Command[] = [
  scriptCommand("python", "python", "Exécute un script Python de ta bibliothèque (onglet Code).", PYTHON_MANUAL("python")),
  scriptCommand("python3", "python", "Comme python.", PYTHON_MANUAL("python3")),
  scriptCommand("node", "js", "Exécute un script JavaScript de ta bibliothèque (fetch vers le réseau simulé).", NODE_MANUAL),
];
