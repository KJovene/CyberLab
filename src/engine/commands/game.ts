import type { Command } from "./types";

const submit: Command = {
  name: "submit",
  summary: "Soumet le flag trouvé pour valider la mission.",
  manual: {
    synopsis: ["submit flag"],
    description: [
      "submit valide la mission avec le flag que tu as trouvé. Un flag ressemble à CYBERLAB{...} : copie-le en entier, accolades comprises. Un flag incorrect est refusé : vérifie ce que tu as copié et recommence.",
    ],
    examples: [
      ["submit CYBERLAB{exemple}", "soumet ce flag."],
    ],
    seeAlso: ["hint"],
  },
  run({ argv, game }) {
    if (!game) {
      return { stdout: "", stderr: "submit: disponible uniquement pendant une mission", exitCode: 1 };
    }
    const flag = argv.slice(1).join(" ");
    if (flag.trim() === "") return { stdout: "", stderr: "usage: submit <flag>", exitCode: 1 };
    // Réponse pas encore recevable (P7-R31) : même message, juste ou faux, rien n'est enregistré.
    const gate = game.submitGate?.() ?? null;
    if (gate !== null) return { stdout: "", stderr: gate, exitCode: 1 };
    if (game.submitFlag(flag)) return { stdout: "[+] Flag valide ! Mission accomplie.", exitCode: 0 };
    return { stdout: "", stderr: "[-] Flag incorrect. Vérifie ce que tu as copié.", exitCode: 1 };
  },
};

const hint: Command = {
  name: "hint",
  summary: "Donne un indice sur l'objectif en cours.",
  manual: {
    synopsis: ["hint"],
    description: [
      "hint donne un indice sur l'objectif en cours quand tu es bloqué. Chaque appel donne un indice plus précis, sur trois niveaux. Chaque indice utilisé réduit un peu l'expérience gagnée pour la mission.",
    ],
    examples: [
      ["hint", "un indice pour l'objectif en cours."],
    ],
    seeAlso: ["submit", "help"],
  },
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
