import type { Command } from "./types";

const help: Command = {
  name: "help",
  summary: "Liste les commandes disponibles.",
  manual: [
    "help",
    "",
    "À quoi ça sert : afficher toutes les commandes disponibles dans CyberLab, avec une courte description.",
    "Pour le détail d'une commande, tape « man <commande> », par exemple : man nmap",
  ].join("\n"),
  run({ session }) {
    const names = session.registry.names();
    const width = Math.max(0, ...names.map((n) => n.length));
    let stdout = "Commandes disponibles dans CyberLab (tape « man <commande> » pour le détail) :\n";
    for (const n of names) {
      const c = session.registry.get(n);
      if (c) stdout += `  ${n.padEnd(width)}  ${c.summary}\n`;
    }
    return { stdout, exitCode: 0 };
  },
};

const man: Command = {
  name: "man",
  summary: "Affiche le manuel d'une commande.",
  manual: [
    "man <commande>",
    "",
    "À quoi ça sert : lire l'aide détaillée d'une commande : son rôle, ses options courantes et des exemples.",
    "Exemples :",
    "  man nmap   manuel de nmap",
    "  man grep   manuel de grep",
    "Tape « help » pour voir toutes les commandes.",
  ].join("\n"),
  run({ argv, session }) {
    const name = argv[1];
    if (name === undefined) {
      return { stdout: "", stderr: "What manual page do you want?\nFor example, try 'man man'.", exitCode: 1 };
    }
    const c = session.registry.get(name);
    if (!c) return { stdout: "", stderr: `No manual entry for ${name}`, exitCode: 16 };
    return { stdout: c.manual + "\n", exitCode: 0 };
  },
};

export const helpCommands: Command[] = [help, man];
