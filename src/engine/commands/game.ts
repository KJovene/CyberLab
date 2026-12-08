import type { Command } from "./types";

const submit: Command = {
  name: "submit",
  summary: "Soumet le flag trouvé pour valider la mission.",
  manual: [
    "submit <flag>",
    "",
    "À quoi ça sert : valider la mission en donnant le flag que tu as trouvé.",
    "Un flag ressemble à CYBERLAB{...}. Copie-le en entier.",
    "",
    "Exemple : submit CYBERLAB{exemple}",
  ].join("\n"),
  run({ argv, game }) {
    if (!game) {
      return { stdout: "", stderr: "submit: disponible uniquement pendant une mission", exitCode: 1 };
    }
    const flag = argv.slice(1).join(" ");
    if (flag.trim() === "") return { stdout: "", stderr: "usage: submit <flag>", exitCode: 1 };
    if (game.submitFlag(flag)) return { stdout: "[+] Flag valide ! Mission accomplie.", exitCode: 0 };
    return { stdout: "", stderr: "[-] Flag incorrect. Vérifie ce que tu as copié.", exitCode: 1 };
  },
};

const hint: Command = {
  name: "hint",
  summary: "Donne un indice sur l'objectif en cours.",
  manual: [
    "hint",
    "",
    "À quoi ça sert : obtenir un indice quand tu es bloqué.",
    "Chaque appel donne un indice plus précis (3 niveaux) pour l'objectif en cours.",
    "",
    "Exemple : hint",
  ].join("\n"),
  run({ game }) {
    if (!game) {
      return { stdout: "", stderr: "hint: disponible uniquement pendant une mission", exitCode: 1 };
    }
    const h = game.requestHint();
    if (!h) return { stdout: "Tous les objectifs sont remplis, plus d'indice nécessaire.", exitCode: 0 };
    return { stdout: `[Indice ${h.level}/3 – ${h.objectiveLabel}] ${h.text}`, exitCode: 0 };
  },
};

export const gameCommands: Command[] = [submit, hint];
