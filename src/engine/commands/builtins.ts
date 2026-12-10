import type { Command } from "./types";

const trueCommand: Command = {
  name: "true",
  summary: "Ne fait rien et réussit (code de sortie 0).",
  manual: [
    "true",
    "",
    "À quoi ça sert : ne rien faire, avec succès (code de sortie 0). Utile pour tester && et || :",
    "  true && echo oui     affiche oui",
    "  true || echo non     n'affiche rien",
  ].join("\n"),
  run() {
    return { stdout: "", exitCode: 0 };
  },
};

const falseCommand: Command = {
  name: "false",
  summary: "Ne fait rien et échoue (code de sortie 1).",
  manual: [
    "false",
    "",
    "À quoi ça sert : ne rien faire, en échouant (code de sortie 1). Utile pour tester && et || :",
    "  false && echo oui    n'affiche rien",
    "  false || echo non    affiche non",
  ].join("\n"),
  run() {
    return { stdout: "", exitCode: 1 };
  },
};

export const builtinCommands: Command[] = [trueCommand, falseCommand];
