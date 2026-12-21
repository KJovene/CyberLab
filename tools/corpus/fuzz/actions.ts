import type { SavedAction } from "@/engine/game/runActions";
import { randomLine } from "./lines";
import { VALUES } from "./lines/curl";
import type { Random } from "./random";

const NUMBERS = [1e21, 1e-7, 5e-324, 1.7976931348623157e308, 9007199254740991, 0.1 + 0.2, -0];
const KEYS = ["", "a", "type", "__proto__", "é", "1", "10", "2"];

function randomJson(random: Random, depth = 0): unknown {
  const nested = () => randomJson(random, depth + 1);
  switch (random.int(depth > 3 ? 7 : 9)) {
    case 0:
      return random.int(1e6);
    case 1:
      return -random.int(100) / 7;
    case 2:
      return random.pick(NUMBERS);
    case 3:
      return random.pick(VALUES);
    case 4:
      return null;
    case 5:
      return true;
    case 6:
      return '\u0000\u001f"\\/\u2028';
    case 7:
      return random.list(0, 3, nested);
    default:
      return Object.fromEntries(random.list(0, 3, () => [random.pick(KEYS), nested()]));
  }
}

/** Action d'un type inconnu, ou d'un type connu mais mal formée : à garder telle quelle. */
function foreignAction(random: Random): SavedAction {
  const json = () => randomJson(random);
  return random.pick<() => SavedAction>([
    () => ({ type: random.pick(["x", "CMD", "cmd ", "é", "constructor", "toString"]), v: json() }),
    () => ({ type: "x", a: json(), b: json() }),
    () => ({ type: "cmd", line: random.int(1e6) }),
    () => ({ type: "cmd" }),
    () => ({ type: "file-write", path: 1 }),
    () => ({ type: "fix-edit", path: json() }),
    () => ({ type: "script", lang: "ruby" }),
  ])();
}

export function randomAction(random: Random): SavedAction {
  return random
    .weighted<{ weight: number; make: () => SavedAction }>([
      { weight: 95, make: () => ({ type: "cmd", line: randomLine(random) }) },
      { weight: 3, make: () => ({ type: "hint" }) },
      { weight: 2, make: () => foreignAction(random) },
    ])
    .make();
}
