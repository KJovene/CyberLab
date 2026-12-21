import { VALUES } from "./curl";
import { quoted, type LineGenerator } from "./quoting";

const FLAG = "CYBERLAB{premier_contact_reussi}";

export const submitLine: LineGenerator = (random) =>
  random.pick([
    `submit ${quoted(random, FLAG)}`, `submit ${FLAG} `, "submit CYBERLAB{ premier_contact_reussi }", "submit", "submit ''", "submit ' ' ' '",
    "submit --help", "submit x --help", `submit '\u00a0${FLAG}\ufeff'`, `submit '\u0085${FLAG}'`, "submit a  b",
    `submit ${quoted(random, random.pick(VALUES))}`, "'submit' x", `sub"mit" ${FLAG}`, "Submit x", "submit '$x' '`'",
  ]);

export const hintLine: LineGenerator = (random) => random.pick(["hint", "hint", "hint --help", "hint a b", "'hint'", "h\\int", "HINT"]);
