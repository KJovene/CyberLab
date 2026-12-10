import { ReplayBudgetError } from "../shell/budget";
import { MAX_OUTPUT } from "../limits";
import type { CommandContext } from "./types";

export { MAX_OUTPUT };
/** Entrée maximale lue par une commande (fichiers cumulés). */
export const MAX_INPUT = MAX_OUTPUT;
/** Nombre maximal de fichiers/chemins passés à une commande. */
export const MAX_FILE_ARGS = 64;
export const INPUT_LIMIT_NOTICE = "(CyberLab) entrée limitée à 1 Mio par commande";

/** Interrompt un rejeu serveur qui dépasse son budget de temps (sans effet en jeu normal). */
export function checkBudget(ctx: Pick<CommandContext, "shouldStop">): void {
  if (ctx.shouldStop?.()) throw new ReplayBudgetError();
}

/** Refus d'une commande interactive (ssh, ftp…) qui n'est pas seule sur sa ligne. */
export function aloneOnLine(tool: string, example: string): string {
  return `(CyberLab) tape « ${tool} » seule sur sa ligne, sans ;, &&, ||, | ni > : par exemple « ${example} ».`;
}

export function tooManyArgs(tool: string) {
  return { stdout: "", stderr: `bash: /usr/bin/${tool}: Argument list too long`, exitCode: 126 };
}

/** Estimation grossière de la taille du programme d'une expression régulière (répétitions imbriquées multipliées). */
export function estimateRegexSize(p: string): number {
  const levels = [{ total: 0, last: 0 }];
  const atom = (size: number) => {
    const cur = levels[levels.length - 1];
    cur.total += size;
    cur.last = size;
  };
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === "\\") {
      i++;
      atom(1);
    } else if (c === "[") {
      let j = i + 1;
      if (p[j] === "^") j++;
      if (p[j] === "]") j++;
      while (j < p.length && p[j] !== "]") j += p[j] === "\\" ? 2 : 1;
      i = j;
      atom(1);
    } else if (c === "(") {
      levels.push({ total: 0, last: 0 });
    } else if (c === ")") {
      const done = levels.length > 1 ? levels.pop()! : { total: 0, last: 0 };
      atom(Math.max(done.total, 1));
    } else if (c === "{") {
      const m = /^\{(\d+)(?:(,)(\d*))?\}/.exec(p.slice(i, i + 24));
      if (!m) {
        atom(1);
        continue;
      }
      const n = Number(m[1]);
      const max = m[2] === undefined ? n : m[3] === "" ? n + 1 : Number(m[3]);
      const mult = Math.max(max, 1);
      const cur = levels[levels.length - 1];
      cur.total += cur.last * (mult - 1);
      cur.last *= mult;
      i += m[0].length - 1;
    } else if (c !== "*" && c !== "+" && c !== "?" && c !== "|") {
      atom(1);
    }
  }
  return levels.reduce((s, l) => s + l.total, 0);
}
