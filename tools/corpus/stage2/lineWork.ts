/** Où s'arrête une ligne qui répète su, sudo, exit, ps ou kill, et ce qu'ils font quand son travail est épuisé. */
import type { SavedAction } from "@/engine/game/runActions";
import { saveFile, trial, type Scenario } from "../scenario";
import { TO_ROOT } from "../trial/passwords";

/** Vingt comptes et groupes de plus, dont le joueur est parfois membre, et `sudo` sans mot de passe. */
const CROWDED: (string | SavedAction)[] = [
  saveFile("comptes.sh", Array.from({ length: 20 }, (_, i) => `u${i}:x:${3000 + i}:${3000 + i}:u${i},,,:/home/u${i}:/bin/bash`)),
  saveFile("groupes.sh", Array.from({ length: 20 }, (_, i) => `u${i}:x:${3000 + i}:${i % 4 === 0 ? "recrue,admin" : ""}`)),
  ...TO_ROOT,
  "cat scripts/comptes.sh >> /etc/passwd; cat scripts/groupes.sh >> /etc/group; echo 'recrue ALL=(ALL:ALL) NOPASSWD: ALL' >> /etc/sudoers",
  "exit",
];

/** 12 000 fois la commande : 10 000 sont permises. La sortie de celle qui est arrêtée laisse son fichier vide. */
const repeated = (command: string): (string | SavedAction)[] => [
  saveFile("f.sh", ["for i in {1..1000}; do", ...Array.from({ length: 12 }, (_, k) => `${command} > m${k} 2>&1`), "done"]),
  "source scripts/f.sh",
  "echo $? $i; for k in {0..11}; do X=$(cat m$k); echo $k ${#X}; done; ps",
];

/** Une forme par commande, la plus coûteuse des formes courantes : 10 000 commandes sont longues à rejouer sans optimisation. */
const REPEATED: Scenario[] = [
  trial("limite-sudo-repete", "10 000 sudo sur une machine de nombreux comptes, seuls ou imbriqués, ou qui lancent ps", [
    ...CROWDED, ...["sudo sudo id", "sudo ps", "sudo -l"].flatMap(repeated),
  ]),
  trial("limite-ps-repete", "10 000 ps, seuls ou dans un tube", [...CROWDED, ...["ps -ef", "ps -u admin -u root", "ps aux | cat"].flatMap(repeated)]),
  trial("limite-su-exit-kill-repetes", "10 000 su refusés, kill, exit d'un sous-shell", [
    ...CROWDED, ...["su admin", "kill -9 99999 99998", ": $(exit 3)"].flatMap(repeated),
  ]),
];

/** Une ligne qui n'a plus de travail, puis `command`. */
const exhausted = (command: string): string => `for i in {1..300}; do cat gros; done > /dev/null 2>&1; ${command}; echo suite $?`;

const EXHAUSTED: Scenario[] = [
  trial("limite-travail-epuise", "su, sudo, exit, ps et kill quand la ligne n'a plus de travail : seule une commande qui en dépense s'arrête", [
    ...CROWDED,
    "X=$(printf 'x%.0s' {1..959}); for i in {1..100}; do echo $X; done > gros",
    ...[
      "su x y", "su admin", "su -x", "sudo id", "sudo -l", "sudo x", "sudo sudo id", "sudo -k", "sudo ps aux", "ps -Z", "ps", "ps -u root", "ps -u personne",
      "ps aux | cat", "kill 99999", "kill -l 9", "kill -l", "echo $(exit 3)", "exit 3 | true",
    ].map(exhausted),
  ]),
];

/** Répète `command`, qui traite du texte : chaque fois que le travail manque, un message de plus. Leur nombre dit où elle s'arrête. */
const cut = (command: string): (string | SavedAction)[] => [
  saveFile("f.sh", ["for i in {1..1000}; do", ...Array.from({ length: 10 }, () => `${command} > /dev/null`), "done"]),
  "source scripts/f.sh",
];

/** Règles à lire : un fichier inclus, un dossier, un fichier absent, et des groupes cherchés un par un, sauf après un nom qui suffit. */
const SEARCHED_RULES: (string | SavedAction)[] = [
  ...TO_ROOT,
  "echo '%absent,%u1,%u2 ALL=ALL' > /etc/sudoers.d/groupes; echo '%u3,recrue,%u4 ALL=(ALL:ALL) NOPASSWD: ALL' > /etc/regles",
  "echo '%u5 ailleurs=ALL' >> /etc/regles; echo '%u6,%u7 ALL=!id' >> /etc/regles; echo '@include regles' >> /etc/sudoers; echo '@include absent' >> /etc/sudoers; echo '@includedir sudoers.d' >> /etc/sudoers",
  "exit",
];

const CUT: Scenario[] = [
  trial("limite-texte-sudo", "commandes coupées faute de travail : sudo, id, ps -u et un programme désigné par son chemin relisent les comptes autant de fois que la référence", [
    ...CROWDED,
    ...TO_ROOT, "echo '%sudo,root ALL=(ALL:ALL) NOPASSWD: ALL' > /etc/sudoers", "exit",
    ...["sudo sudo ps aux", "sudo ps aux | cat", "sudo cat /etc/passwd", "id -Gn recrue | cat /etc/passwd /etc/passwd /etc/passwd", "/bin/ps -u admin aux", "id | cat /etc/passwd /etc/passwd /etc/passwd"].flatMap(cut),
    ...SEARCHED_RULES,
    ...["sudo ps aux", "sudo cat /etc/passwd"].flatMap(cut),
  ]),
  trial("limite-texte-entree", "commandes coupées faute de travail : le chemin d'un fichier lu par `<` est parcouru une fois de plus que celui d'un argument", [
    ...CROWDED,
    "cat /etc/passwd /etc/passwd /etc/passwd > gros; echo ./gros > nom",
    ...["cat < /etc/passwd", "cat < gros", "cat gros", "cat < gros < /etc/passwd", "sudo cat < /etc/passwd", "bash -c 'cat' < gros"].flatMap(cut),
  ]),
];

const LISTS = "sudo -u admin sudo -l";
const NO_RULE = "echo 'root ALL=(ALL) ALL' > /etc/sudoers; echo 'admin ALL=(appli) NOPASSWD: ALL' >> /etc/sudoers";
const CHANGES: Scenario[] = [
  trial("sudo-regles-changees-en-ligne", "sudo, id et ps voient aussitôt ce qui vient de changer dans les comptes et les règles, même depuis un $(…)", [
    ...TO_ROOT,
    `${LISTS}; echo 'admin ALL=/usr/bin/id' >> /etc/sudoers; ${LISTS}; ${NO_RULE}; ${LISTS}; > /etc/sudoers; ${LISTS}; sudo id`,
    `${NO_RULE}; echo '@include plus' >> /etc/sudoers; ${LISTS}; echo 'admin ALL=/usr/bin/ps' > /etc/plus; ${LISTS}; X=$(echo '%zg ALL=/usr/bin/cat' >> /etc/plus); ${LISTS}`,
    `echo 'zg:x:4100:admin' >> /etc/group; ${LISTS}; echo 'admin ALL=!x' > /etc/sudoers.d/z; ${LISTS}; echo '@includedir sudoers.d' >> /etc/sudoers; ${LISTS}; > /etc/sudoers.d/z; ${LISTS}`,
    "id zed; ps -u zed; echo 'zed:x:4000:4100::/:/bin/sh' >> /etc/passwd; id zed; ps -u zed; X=$(echo 'zg2:x:4200:zed' >> /etc/group); id zed; sudo -u zed id",
    `for r in ALL /usr/bin/id '!/usr/bin/id'; do echo "admin ALL=(ALL) NOPASSWD: $r" >> /etc/sudoers; ${LISTS}; sudo -u admin sudo id; done`,
    "exit",
  ]),
  trial("sudo-groupes-du-shell", "les règles de sudo gardées sont celles d'une identité entière : un shell ouvert avant l'ajout d'un groupe ne profite pas de celles d'un shell qui a ce groupe", [
    ...TO_ROOT,
    "echo 'zg:x:4100:recrue' >> /etc/group",
    "echo '%zg ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers; echo 'root ALL=(ALL) NOPASSWD: ALL' >> /etc/sudoers",
    "sudo -u recrue sudo id",
    "exit",
    "sudo -k",
    "sudo id | cat",
    "sudo -l",
    "mauvais",
  ]),
];

export const LINE_WORK_SCENARIOS: Scenario[] = [...REPEATED, ...EXHAUSTED, ...CUT, ...CHANGES];
