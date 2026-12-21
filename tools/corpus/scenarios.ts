/**
 * Scénarios de l'étape 1 : la mission « Premier contact » avec `cat`, `nmap`, `curl`, `submit`, `hint`, et la
 * syntaxe de shell portée (mots, guillemets simples et doubles, échappements). Une ligne dont le résultat
 * dépend d'autre chose (autre commande, tube, redirection, variable, motif…) attend une étape suivante :
 * `record.test.ts` le vérifie.
 */
import type { SavedAction } from "@/engine/game/runActions";
import { GENERATED_SCENARIOS } from "./generated";
import { CURL_SCENARIOS, NMAP_SCENARIOS } from "./networkScenarios";
import { FLAG, hint, IP, LOGIN, play, repeat, SOLUTION, SUBMIT, URL, type Scenario } from "./scenario";

/** `before` + remplissage + `after`, long d'exactement 500 unités UTF-16 (longueur maximale d'une ligne). */
function line500(before: string, fill: string, after = ""): string {
  const room = 500 - before.length - after.length;
  return before + fill.repeat(Math.floor(room / fill.length)) + "x".repeat(room % fill.length) + after;
}

const LONG_NAME = line500("", "x");

/** Commandes qui n'existent dans aucune étape : « command not found ». */
export const UNKNOWN_COMMANDS = ["nmpa", "Cat", "CAT", "été", "🔑", "", "cat mission.txt", "cat\u00a0mission.txt", "hint\u00a0", "\u0085", "\u180e", "-n", LONG_NAME];

/**
 * Actions inconnues aux valeurs JSON variées, acceptées par le serveur actuel. Écrites en JSON : dans un objet
 * JavaScript, `__proto__` désignerait le prototype au lieu d'une clé.
 */
const FOREIGN_JSON = JSON.parse(String.raw`[
  { "type": "nombres", "valeurs": [0, -1, 4294967296, 9007199254740991, -9007199254740991, 0.1, -2.5, 1e21, 1.5e-7] },
  { "type": "imbrique", "objet": { "a": { "b": [[], {}, [null, true, false, { "c": "" }]] } }, "vide": null },
  { "type": "textes", "accent": "\u00e9t\u00e9 é", "emoji": "🔑 👩‍💻", "controle": "\u0000\u0001\u001f\u2028", "echappe": "\"\\\/\n\t", "clé é🔑": 1 },
  { "type": "cles", "": "clé vide", "10": "dix", "2": "deux", "__proto__": { "a": 1 }, "constructor": "x", "dedans": { "__proto__": 1, "": 2 } }
]`) as SavedAction[];

const GAME: Scenario[] = [
  play("solution", "chemin de solution, sans indice", SOLUTION),
  play("solution-par-nom", "solution avec le nom de la machine et /index.html", [
    "cat /home/recrue/mission.txt",
    "nmap -sV web01.studiopixel.local",
    "curl http://web01.studiopixel.local/index.html",
    "curl -X POST -d user=webadmin -d pass=Pixel2024! http://web01.studiopixel.local/login",
    `submit '${FLAG}'`,
  ]),
  play("solution-avec-indices", "XP réduite de 10 % par indice", [hint, ...SOLUTION.slice(0, 2), hint, ...SOLUTION.slice(2, 4), "hint", SOLUTION[4]]),
  play("solution-puis-suite", "la partie continue après la capture", [...SOLUTION, "cat mission.txt", LOGIN, "submit faux", hint]),
  play("indices-lire-ordre", "trois niveaux d'indice, puis le troisième répété", repeat(4, hint)),
  play("indices-scanner", "indices de l'objectif 2", [...SOLUTION.slice(0, 1), ...repeat(4, hint)]),
  play("indices-visiter", "indices de l'objectif 3", [...SOLUTION.slice(0, 2), ...repeat(4, hint)]),
  play("indices-connexion", "indices de l'objectif 4", [...SOLUTION.slice(0, 3), ...repeat(4, hint)]),
  play("indices-flag", "indices de l'objectif 5", [...SOLUTION.slice(0, 4), ...repeat(4, hint)]),
  play("indices-plancher-xp", "sept indices : XP au plancher de 50 %", [...repeat(7, hint), ...SOLUTION]),
  play("indices-tous-objectifs-faits", "indice refusé : non journalisé, l'horloge n'avance pas", [...SOLUTION, hint, "hint", hint, `curl -I ${URL}/`]),
  play("hint-commande", "commande hint : trois niveaux, arguments ignorés, aide", ["hint", "hint", "hint 3", "hint", "hint --help", "hint -x", "cat mission.txt", "hint"]),
  play("hint-bouton-et-commande", "le bouton et la commande partagent les niveaux", ["hint", hint, "hint", hint]),
  play("objectifs-dans-le-desordre", "objectif courant : le premier non fait", [`curl ${URL}/`, hint, LOGIN, hint, `nmap -p 80 ${IP}`, "cat mission.txt", hint, SUBMIT]),
  play("flag-direct", "capture sans aucun autre objectif ni chemin", [SUBMIT, hint, "hint", "cat mission.txt"]),
  play("flag-mauvais", "flags refusés : casse, morceau, accents, emoji, option", [
    "submit CYBERLAB{faux}",
    "submit cyberlab{premier_contact_reussi}",
    "submit premier_contact_reussi",
    "submit CYBERLAB",
    "submit CYBERLAB{réussi}",
    "submit 'CYBERLAB{🔑}'",
    "submit -x",
    `submit ${FLAG} ${FLAG}`,
    `submit CYBERLAB {premier_contact_reussi}`,
  ]),
  play("flag-deux-fois", "flag juste soumis deux fois : deux événements", [...SOLUTION.slice(0, 4), SUBMIT, SUBMIT]),
  play("flag-mauvais-puis-bon", "un refus ne bloque pas la suite", ["submit CYBERLAB{faux}", "submit CYBERLAB{faux}", SUBMIT, "submit CYBERLAB{faux}"]),
  play("flag-espaces", "blancs retirés autour du flag (trim de JavaScript)", [
    `submit "  ${FLAG}  "`,
    `submit   ${FLAG}   `,
    `submit "\t${FLAG}\t"`,
    `submit "\u00a0${FLAG}\u00a0"`,
    `submit "\ufeff${FLAG}"`,
    `submit "\u0085${FLAG}"`,
    `submit "${FLAG}" ""`,
  ]),
  play("submit-sans-flag", "usage de submit et aide", ["submit", 'submit ""', "submit '   '", "submit --help", "submit --help faux", "submit faux --help"]),
  play("action-inconnue", "action d'un type inconnu au milieu : gardée, sans effet, comptée par l'horloge", [
    "cat mission.txt",
    `curl -I ${URL}/`,
    { type: "note-future", texte: "à relire 🔑", details: { ligne: 3, poids: 1.5, epingle: true, etiquettes: ["é", null] } },
    `curl -I ${URL}/`,
    hint,
    ...SOLUTION.slice(1),
  ]),
  play("action-inconnue-json", "actions inconnues : grands nombres, imbrications, échappements, clé vide et __proto__", [
    "cat /etc/hosts",
    ...FOREIGN_JSON,
    `curl -I ${URL}/`,
  ]),
  play("action-mal-formee", "type connu mais mal formé : gardé tel quel, jamais exécuté", [
    "cat mission.txt",
    { type: "cmd", line: 42 },
    { type: "cmd" },
    { type: "script", lang: "ruby", file: "a.rb" },
    `curl -I ${URL}/`,
  ]),
];

const CAT: Scenario[] = [
  play("cat-aide", "cat --help en premier argument, ou ailleurs", ["cat --help", "cat --help mission.txt", "cat mission.txt --help"]),
  play("cat-chemins", "chemins relatifs, absolus, « . » et « .. »", [
    "cat ./mission.txt",
    "cat ../recrue/mission.txt",
    "cat /home/recrue/../recrue/./mission.txt",
    "cat //etc//hosts",
    "cat ../../etc/hosts",
    "cat ../../../../etc/hosts",
  ]),
  play("cat-comptes", "comptes préparés sur kali, /etc/shadow refusé", ["cat /etc/passwd", "cat /etc/group", "cat /etc/shadow", "cat /etc/passwd /etc/shadow /etc/group"]),
  play("cat-numeros", "-n, -b, -s", ["cat -n mission.txt", "cat -b mission.txt", "cat -s mission.txt", "cat -n /etc/hosts"]),
  play("cat-invisibles", "-A, -E, -T, -v, -e, -t, -u : octets UTF-8 en M-", ["cat -A mission.txt", "cat -E /etc/hosts", "cat -T /etc/hosts", "cat -v mission.txt", "cat -e mission.txt", "cat -t mission.txt", "cat -u /etc/hosts"]),
  play("cat-options-combinees", "lettres groupées, options après le fichier, -b l'emporte sur -n", ["cat -nE /etc/hosts", "cat -bn mission.txt", "cat -nb mission.txt", "cat -n -s -E mission.txt", "cat /etc/hosts -n", "cat -un /etc/hosts"]),
  play("cat-options-longues", "formes longues", [
    "cat --number /etc/hosts",
    "cat --number-nonblank mission.txt",
    "cat --squeeze-blank mission.txt",
    "cat --show-ends /etc/hosts",
    "cat --show-tabs /etc/hosts",
    "cat --show-nonprinting mission.txt",
    "cat --show-all mission.txt",
  ]),
  play("cat-option-inconnue", "options non simulées", ["cat -z mission.txt", "cat -nz mission.txt", "cat --zero mission.txt", "cat --number=3 mission.txt", "cat ---", "cat -é mission.txt"]),
  play("cat-plusieurs-fichiers", "fichiers à la suite, numéros continus", ["cat mission.txt /etc/hosts", "cat -n /etc/hosts /etc/hosts", "cat -b mission.txt /etc/hosts"]),
  play("cat-erreurs", "absent, dossier, chemin vide, « / » final, droits", [
    "cat absent",
    "cat absent.txt autre",
    "cat /etc",
    "cat .",
    "cat /",
    'cat ""',
    "cat mission.txt/",
    "cat mission.txt/x",
    "cat /absent/x",
    "cat /root",
    "cat /root/flag.txt",
  ]),
  play("cat-erreur-et-contenu", "erreurs affichées avant le contenu (chunks)", ["cat absent mission.txt", "cat mission.txt absent", "cat /etc/hosts absent /etc/hosts /etc/shadow", "cat -n absent /etc/hosts"]),
  play("cat-entree-vide", "sans fichier et « - » : entrée vide", ["cat", "cat -", "cat -n", "cat - /etc/hosts -"]),
  play("cat-double-tiret", "fin des options", ["cat -- /etc/hosts", "cat -- -n", "cat -n -- /etc/hosts", "cat --"]),
  play("cat-trop-de-fichiers", "64 fichiers au plus", [`cat ${"a ".repeat(64).trim()}`, `cat ${"a ".repeat(65).trim()}`]),
  play("cat-nom-trop-long", "nom de fichier de 255 puis 256 caractères", [`cat ${"a".repeat(255)}`, `cat ${"a".repeat(256)}`, `cat ${"é".repeat(255)}`]),
];

const SHELL: Scenario[] = [
  play("ligne-vide", "ligne vide ou blanche : ni journal, ni événement, ni pas d'horloge", ["", "   ", "\t", "\u00a0", `curl -I ${URL}/`, "", `curl -I ${URL}/`]),
  play("ligne-blanche-unicode", "blancs du trim de JavaScript : U+0085 et U+180E n'en sont pas ; U+00A0 ne sépare pas les mots", [
    "\ufeff",
    `curl -I ${URL}/`,
    "\u0085",
    `curl -I ${URL}/`,
    "\u2028",
    "\u3000",
    "\u2003",
    `curl -I ${URL}/`,
    "\u180e",
    "hint\u00a0",
    `curl -I ${URL}/`,
  ]),
  play("commande-inconnue", "command not found", ["nmpa 10.10.0.10", "Cat mission.txt", "CAT", "été", "🔑 x", '""', '"cat mission.txt"', "cat\u00a0mission.txt", "-n"]),
  play("ligne-500", "lignes de 500 caractères (unités UTF-16)", [
    line500("cat ", "a"),
    line500("submit ", "é"),
    line500("submit '", "🔑", "'"),
    line500('curl -d "user=webadmin&pass=', "x", `" ${URL}/login`),
    line500(`curl ${URL}/`, "a/"),
    line500(`nmap ${IP}`, " "),
    LONG_NAME,
  ]),
  play("espaces", "blancs entre les mots : espaces et tabulations", ["  cat   mission.txt  ", "\tcat\t/etc/hosts", "cat \t /etc/hosts\t", `nmap  -p  80  ${IP}`]),
  play("guillemets", "mots entre guillemets, collés, vides", [
    'cat "mission.txt"',
    "cat 'mission.txt'",
    `c'a't "miss"ion.'txt'`,
    `"cat" mission.txt`,
    `cat "a b" 'c d'`,
    `cat "l'ordre" 'dit "oui"'`,
    `cat "" ''`,
    `cat ""mission.txt''`,
    `cat 'a\\b' "a\\b"`,
  ]),
  play("echappements", "barre oblique inverse, hors et dans les guillemets doubles", [
    "cat mission\\.txt",
    "\\cat mission.txt",
    "cat a\\ b",
    "cat a\\\\b",
    `cat \\"a\\" \\'b\\'`,
    `cat "a\\"b" "a\\\\b" "a\\$b" "a\\\`b" "a\\nb"`,
    "cat \\é \\🔑.txt",
    "cat fin\\",
  ]),
  play("caracteres-proteges", "caractères spéciaux du shell protégés : simples lettres", [
    `cat '$HOME' "\\$HOME" \\$HOME`,
    `cat '*' "*" \\* '?' "[a]"`,
    `cat 'a|b' "a;b" a\\&b 'a>b' "a<b"`,
    `cat '#a' "#b" \\#c d#e`,
    `cat '{a,b}' "{a,b}" \\{a,b\\}`,
    `cat '!!' '!cat'`,
    "cat '`x`' '$(x)' '(x)'",
  ]),
  play("point-d-exclamation", "« ! » simple caractère : en fin de mot, devant une espace ou « = »", ["cat a!", "cat a! b", "cat a!=b", "cat !"]),
  play("guillemet-ouvert", "guillemet jamais fermé : erreur d'analyse, code 2, journalisée", ['cat "mission.txt', "cat 'mission.txt", `submit "${FLAG}`, `cat l'ordre`, `curl -I ${URL}/`]),
  play("accents-emojis", "accents, apostrophes et emojis dans chaque commande", [
    "cat é.txt",
    'cat "clé 🔑.txt" "👩‍💻"',
    'cat "e\u0301.txt" "\u00e9.txt"',
    `curl -d "user=é&pass=🔑" ${URL}/login`,
    `curl -d "user=webadmin&pass=l'été" ${URL}/login`,
    `curl ${URL}/été`,
    `curl "${URL}/🔑?clé=é"`,
    `curl -i ${URL}/%C3%A9t%C3%A9`,
    `curl -X é🔑 ${URL}/absent`,
    "nmap 🔑",
    "submit é🔑",
  ]),
  play("evenements-repetes", "événement identique au précédent : gardé une seule fois", [
    "cat mission.txt",
    "cat mission.txt",
    "cat mission.txt /etc/hosts mission.txt",
    `curl ${URL}/`,
    `curl -s ${URL}/`,
    `curl ${URL}/login`,
    `curl ${URL}/`,
    `nmap -p 80 ${IP}`,
    `nmap -p 80 ${IP}`,
    "submit faux",
    "submit faux",
  ]),
  play("horloge-actions", "commande hint et commande inconnue : une seconde chacune", [`curl -I ${URL}/`, "hint", `curl -I ${URL}/`, "nmpa", `curl -I ${URL}/`]),
  play("horloge-fin-annee", "une seconde par action : passage à l'année suivante", [`curl -I ${URL}/`, `nmap ${IP}`, `curl -I ${URL}/`, `nmap -sn ${IP}`], "2026-12-31T23:59:58.000Z"),
  play("horloge-29-fevrier", "année bissextile, millisecondes", [`curl -I ${URL}/`, `curl -I ${URL}/`, `nmap -sn ${IP}`], "2028-02-29T23:59:58.750Z"),
  play("horloge-bornes-basse", "première date acceptée", [`curl -I ${URL}/`, `nmap -sn ${IP}`], "2000-01-01T00:00:00.000Z"),
  play("horloge-bornes-haute", "dernière date acceptée", [`curl -I ${URL}/`, `nmap -sn ${IP}`], "2099-12-31T23:59:59.999Z"),
];

export const SCENARIOS: Scenario[] = [...GAME, ...CAT, ...NMAP_SCENARIOS, ...CURL_SCENARIOS, ...SHELL, ...GENERATED_SCENARIOS];
