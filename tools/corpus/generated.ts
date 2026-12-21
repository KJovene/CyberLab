/**
 * Lignes générées : combinaisons trop nombreuses pour être écrites à la main. Le générateur est déterministe
 * (graine fixe) et ne produit que la syntaxe portée à l'étape 1.
 */
import { play, type Scenario } from "./scenario";

/** Suite pseudo-aléatoire (xorshift32) : entier de 0 à `n` - 1. */
function randomInts(seed: number): (n: number) => number {
  let x = seed;
  return (n) => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) % n;
  };
}

/** Sous-ensembles de `items`, dans l'ordre (le vide d'abord). */
function subsets(items: readonly string[]): string[][] {
  return Array.from({ length: 1 << items.length }, (_, mask) => items.filter((_item, i) => mask & (1 << i)));
}

/** Morceaux de mot, dont les caractères que le shell traite à part quand ils ne sont pas protégés. */
const PIECES = ["a", "mission", ".txt", "é", "🔑", " ", "  ", "\\", "$", "$HOME", "*", "?", "[x]", "{a,b}", "~", "#", "|", ";", "&", ">", "<", "(", "`", "="];
const BARE = ["a", "mission", ".txt", "é", "🔑", "=", "b-c", "1"];

/** Un mot fait de morceaux nus, entre guillemets simples, doubles, ou échappés caractère par caractère. */
function randomWord(int: (n: number) => number): string {
  const pick = (list: readonly string[]) => list[int(list.length)];
  // Premier morceau nu : le mot n'est ni une option, ni un commentaire, ni un tilde.
  let word = pick(["a", "é", "x"]);
  for (let k = 1 + int(4); k > 0; k--) {
    const piece = pick(PIECES);
    switch (int(4)) {
      case 0:
        word += pick(BARE);
        break;
      case 1:
        word += `'${piece}'`;
        break;
      case 2:
        word += `"${piece.replace(/[\\$`]/g, "\\$&")}"`;
        break;
      default:
        word += [...piece].map((c) => `\\${c}`).join("");
    }
  }
  return word;
}

/** `cat` affiche chaque mot tel que le shell l'a compris, dans son message d'erreur. */
function quotingLines(seed: number): string[] {
  const int = randomInts(seed);
  return Array.from({ length: 25 }, () => `cat ${Array.from({ length: 1 + int(4) }, () => randomWord(int)).join(" ")}`);
}

function portLines(seed: number): string[] {
  const int = randomInts(seed);
  const port = () => 1 + int(int(3) === 0 ? 65535 : 100);
  const part = () => {
    const [a, b] = [port(), port()].sort((x, y) => x - y);
    return [`${a}`, `${a}-${b}`, `${a}-${a + int(12)}`, `${a}`][int(4)];
  };
  return Array.from({ length: 25 }, () => {
    const spec = Array.from({ length: 1 + int(5) }, part).join(",");
    return `nmap ${["", "-sV ", "-Pn "][int(3)]}-p ${spec} ${["10.10.0.10", "10.10.0.10", "10.10.0.2", "10.10.0.99"][int(4)]}`;
  });
}

const NMAP_LINES = subsets(["-sV", "-sn", "-Pn"]).flatMap((flags) =>
  ["10.10.0.10", "10.10.0.99", "10.10.0.0/24"].map((target) => ["nmap", ...flags, target].join(" ")),
);
const CURL_LINES = subsets(["i", "I", "s", "S", "L"]).flatMap((flags) =>
  ["http://10.10.0.10/login", "http://10.10.0.10:81/"].map((url) => (flags.length > 0 ? `curl -${flags.join("")} ${url}` : `curl ${url}`)),
);

export const GENERATED_SCENARIOS: Scenario[] = [
  ...[1, 2, 3, 4].map((n) => play(`genere-guillemets-${n}`, "mots tirés au sort : guillemets, échappements, caractères spéciaux protégés", quotingLines(7919 * n))),
  play("genere-nmap-options", "toutes les combinaisons de -sV, -sn, -Pn sur trois cibles", NMAP_LINES),
  ...[1, 2].map((n) => play(`genere-nmap-ports-${n}`, "listes et plages de ports tirées au sort", portLines(104729 * n))),
  play("genere-curl-options", "toutes les combinaisons de -i, -I, -s, -S, -L sur une page et un port fermé", CURL_LINES),
];
