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

export const LINE_WORK_SCENARIOS: Scenario[] = [...REPEATED, ...EXHAUSTED];
