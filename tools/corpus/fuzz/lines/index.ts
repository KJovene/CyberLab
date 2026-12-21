import type { Random } from "../random";
import { catLine } from "./cat";
import { curlLine, redirectedLine } from "./curl";
import { hintLine, submitLine } from "./game";
import { nmapLine } from "./nmap";
import type { LineGenerator } from "./quoting";
import { blankLine, quotingLine, unknownCommandLine } from "./syntax";

/** Commandes comparées et leur fréquence. Une nouvelle commande : un fichier dans ce dossier et une ligne ici. */
const LINES: readonly { weight: number; line: LineGenerator }[] = [
  { weight: 26, line: catLine },
  { weight: 22, line: nmapLine },
  { weight: 26, line: curlLine },
  { weight: 4, line: redirectedLine },
  { weight: 3, line: submitLine },
  { weight: 3, line: hintLine },
  { weight: 3, line: blankLine },
  { weight: 2, line: unknownCommandLine },
  { weight: 6, line: quotingLine },
];

export const randomLine = (random: Random): string => random.weighted(LINES).line(random);
