/** Fichiers de l'onglet Code, fichiers surveillés, horloge, pages rechargées et points délicats du plan. */
import type { SavedAction } from "@/engine/game/runActions";
import { hint, interrupt, reload, repeat, saveFile, trial, type Scenario } from "../scenario";
import { passwordOf, TO_ADMIN, TO_ROOT } from "../trial/passwords";

const ADMIN = passwordOf("admin");
const VERIF = ["#!/bin/bash", "for h in $(cat ~/hotes.txt); do", '  echo "$h vérifié"', "done"];

const SAVED_FILES: Scenario[] = [
  trial("fichier-enregistre", "dossiers créés, droits, événements, contenu", [
    saveFile("outils/verif.sh", VERIF), "cat scripts/outils/verif.sh", "bash scripts/outils/verif.sh", "./scripts/outils/verif.sh",
    "test -O scripts/outils/verif.sh; echo $?; echo scripts/*", saveFile("outils/autre.sh", ["echo é🔑"]), "bash scripts/outils/autre.sh",
  ]),
  trial("fichier-sans-changement", "même contenu : ni action ni événement", [
    saveFile("a.sh", ["echo 1"]), saveFile("a.sh", ["echo 1"]), "true", saveFile("a.sh", ["echo 1"]), "echo 'echo 1' > scripts/a.sh",
    saveFile("a.sh", ["echo 1"]), "echo 'echo 2' > scripts/a.sh", saveFile("a.sh", ["echo 1"]), "cat scripts/a.sh",
  ]),
  trial("fichier-ecritures-fusionnees", "enregistrements à la suite : une seule action, à la même heure", [
    "echo avant", saveFile("a.sh", ["echo 1"]), saveFile("a.sh", ["echo 2"]), saveFile("a.sh", ["echo 3"]),
    "> temoin; [ temoin -nt scripts/a.sh ]; echo $?; bash scripts/a.sh", saveFile("a.sh", ["echo 4"]), saveFile("b.sh", ["echo b"]),
    saveFile("a.sh", ["echo 5"]), "bash scripts/a.sh; bash scripts/b.sh",
  ]),
  trial("fichier-retour-au-contenu", "écritures fusionnées qui ramènent le contenu d'avant : le rejeu garde l'heure", [
    saveFile("a.sh", ["echo 1"]), "true", saveFile("a.sh", ["echo 2"]), saveFile("a.sh", ["echo 1"]), "echo > temoin; [ temoin -nt scripts/a.sh ]; echo $?",
    reload, "bash scripts/a.sh; [ temoin -nt scripts/a.sh ]; echo $?",
  ]),
  trial("fichier-chemins-refuses", "chemins hors des règles", [
    ...["../x.sh", "/etc/x.sh", "a/../b.sh", "x.py", "x.sh.txt", ".sh", "a//b.sh", "./a.sh", "", "é.sh", "a b.sh", "a/.sh", "a.SH", `${"d/".repeat(59)}a.sh`].map((path) => saveFile(path, ["echo"])),
    saveFile(`${"d".repeat(117)}.sh`, ["echo long"]), "echo scripts/*", saveFile("x.y.sh", ["echo ok"]), "bash scripts/x.y.sh",
  ]),
  trial("fichier-ecriture-impossible", "scripts est un fichier, un dossier porte le nom du fichier, droits", [
    "echo > scripts", saveFile("a.sh", ["echo a"]), "cat scripts", ...TO_ROOT, "echo root > /home/recrue/scripts", "exit", saveFile("b/a.sh", ["echo a"]),
    "cat scripts",
  ]),
  trial("fichier-dossier-ou-droits", "dossier à la place du fichier, fichier de root", [
    saveFile("d.sh/a.sh", ["echo a"]), saveFile("d.sh", ["echo d"]), saveFile("d.sh/a.sh/b.sh", ["echo d"]), ...TO_ROOT,
    "umask 077; echo root > /home/recrue/scripts/r.sh", "exit", saveFile("r.sh", ["echo r"]), "cat scripts/r.sh", saveFile("s.sh", ["echo s"]),
    "bash scripts/s.sh",
  ]),
  trial("fichier-trop-gros", "100 000 octets au plus", [saveFile("gros.sh", "é".repeat(50_001)), "echo scripts*"]),
  trial("fichier-pendant-un-mot-de-passe", "un fichier s'enregistre pendant une saisie, et toujours chez recrue", [
    "su admin", saveFile("a.sh", ["echo a"]), ADMIN, "whoami; cat /home/recrue/scripts/a.sh", saveFile("b.sh", ["echo b"]), "exit", "bash scripts/b.sh",
  ]),
  trial("fichier-disque-plein", "dossiers créés puis écriture refusée : l'action est journalisée, l'horloge avance", [
    "for i in {1..15}; do printf '%0262144d' 0 > /tmp/f$i; done; printf '%0255000d' 0 > /tmp/g", saveFile("d/a.sh", "#".repeat(8_000)),
    "echo scripts/*; curl -sI http://10.10.0.10/", reload, "echo scripts/*; curl -sI http://10.10.0.10/", saveFile("d/a.sh", "#".repeat(8_000)),
    "curl -sI http://10.10.0.10/", saveFile("d/b.sh", ["echo b"]), "bash scripts/d/b.sh",
  ]),
];

const WATCHES: Scenario[] = [
  trial("surveille-contenu", "contenu de fin de ligne testé à chaque écriture", [
    "echo non > rapport.txt", "echo 10.10.0.10 > rapport.txt", "echo suite >> rapport.txt", "cat rapport.txt",
    "echo 10.10.0.10 > rapport.txt; echo non > rapport.txt", "echo 10.10.0.10 > autre.txt", "echo 10.10.0.10 > rapport.txt", "echo 10.10.0.10 > rapport.txt",
    "echo -n >> rapport.txt",
  ]),
  trial("surveille-script", "ce qu'un script lancé à l'invite a écrit lui-même", [
    "./bin/rapport.sh", "bash bin/rapport.sh", "echo 10.10.0.10 > rapport.txt; bash bin/modele.sh", saveFile("ajout.sh", ["echo fini >> ~/rapport.txt"]),
    "bash scripts/ajout.sh", saveFile("tout.sh", ["bash bin/rapport.sh"]), "bash scripts/tout.sh", saveFile("sortie.sh", ["echo 10.10.0.10"]),
    "bash scripts/sortie.sh > rapport.txt", "bash scripts/sortie.sh | cat > rapport.txt", "source bin/rapport.sh", "bash -c 'echo 10.10.0.10 > rapport.txt'",
    "bash < bin/rapport.sh",
  ]),
  trial("surveille-modification", "fichier abîmé puis remis en état", [
    "cat preuve.txt", "echo ajout >> preuve.txt", "echo 'preuve intacte' > preuve.txt", "> preuve.txt; echo 'preuve intacte' > preuve.txt",
    "echo a > preuve.txt; cat absent", ...TO_ROOT, "echo root > /home/recrue/preuve.txt",
  ]),
  trial("surveille-pendant-un-script-arrete", "script arrêté par une erreur ou par une limite", [
    saveFile("a.sh", ["echo 10.10.0.10 > ~/rapport.txt", "set -e"]), "bash scripts/a.sh",
    saveFile("b.sh", ["echo 10.10.0.10 > ~/rapport.txt", "for i in {1..2000}; do :; done"]), "bash scripts/b.sh",
    saveFile("c.sh", ["echo 10.10.0.10 > ~/rapport.txt", "for i in {1..999} a b; do :; done"]), "bash scripts/c.sh", saveFile("d.sh", ["exit 1"]),
    "bash scripts/d.sh",
  ]),
];

const CLOCK: Scenario[] = [
  trial("horloge-pas-comptes", "lignes vides, Ctrl+C sans programme et rappels refusés n'avancent pas l'heure", [
    "> a", "", interrupt, "!99", "> b; [ b -nt a ]; echo $?", "curl -sI http://10.10.0.10/", hint, reload, interrupt, "curl -sI http://10.10.0.10/", "su admin",
    interrupt, "curl -sI http://10.10.0.10/",
  ]),
  trial("horloge-dates-de-fichiers", "date d'un fichier : celle de l'action qui l'écrit", [
    "echo 1 > a; echo 2 > b; [ a -nt b ]; echo $?; [ a -ot b ]; echo $?", "echo 3 >> a", "[ a -nt b ]; echo $?", "echo -n >> b", "[ b -nt a ]; echo $?",
    "D=$(curl -sI http://10.10.0.10/ | cat -v); echo ${D%Content*}",
  ]),
];

/** Beaucoup d'événements par ligne : chaque tour rouvre des fichiers à tour de rôle. */
const flood = (turns: number): SavedAction => ({ type: "cmd", line: `for i in {1..${turns}}; do : ${"> /tmp/a > /tmp/b ".repeat(24)}; done` });
/** 49 événements par tour. */
const FLOOD = flood(1000);

/** Une série par point délicat du plan 11 (« Review Focus »). */
const REVIEW: Scenario[] = [
  trial("revue1-variable-qui-double", "X=$X$X en boucle : borne de caractères", [
    "X=a; for i in {1..30}; do X=$X$X; done; echo jamais", "echo ${#X}", "for i in {1..1000}; do Y=$Y$X; done", "echo ${#Y}; echo vivant",
  ]),
  trial("revue1-bash-c-imbriques", "bash -c qui se relance par une variable exportée", [
    "export X='bash -c \"$X\"'; bash -c \"$X\"; echo jamais", "export Y='sh -c \"$Y\"'; sh -c \"$Y\"; echo jamais",
    "export X='[ ${#N} -lt 4000 ] && N=x$N bash -c \"$X\"; true'; bash -c \"$X\"; echo fin",
    "export X='[ ${#N} -lt 5 ] && N=x$N bash -c \"$X\"; true'; bash -c \"$X\"; echo fin", "echo vivant",
  ]),
  trial("revue1-chaines-melangees", "source, bash -c, $(…) et for : 64 niveaux en tout", [
    saveFile("k.sh", [`${"for a in b; do ".repeat(30)}echo $(source ~/scripts/k.sh)${"; done".repeat(30)}`]),
    saveFile("m.sh", [`${"for a in b; do ".repeat(30)}bash -c 'bash ~/scripts/m.sh'${"; done".repeat(30)}`]),
    saveFile("z.sh", ["export Z='echo $(bash -c \"$Z\")'; bash -c \"$Z\""]), "bash scripts/k.sh", "bash scripts/m.sh; echo jamais", "bash scripts/z.sh",
    "echo $(echo $(echo $(bash scripts/k.sh)))", "echo vivant",
  ]),
  trial("revue1-substitutions-et-scripts", "$(…) dans des scripts : les deux bornes", [
    saveFile("s.sh", ["echo $(bash scripts/s.sh)"]), "bash scripts/s.sh; echo jamais", saveFile("t.sh", ["echo $(echo $(echo $(source scripts/t.sh)))"]),
    "source scripts/t.sh; echo jamais", "echo vivant",
  ]),
  trial("revue2-accents", "accents : motifs, longueur, printf, intervalles", [
    "X=éàé; echo ${X#é} ${X%é} ${X##*à} ${#X} ${X#?}", "printf '[%-5s|%5s|%.2s|%c]\\n' é éàü éàü éa", "cd logs; echo [é-ü]* [!é]* ?té*",
    "printf '%s\\n' 'e\u0301' | cat -v", "X='e\u0301'; echo ${#X} ${X#?} ${X#é}", "[ é = 'e\u0301' ]; echo $?; [ é \\> e ]; echo $?",
    "> ~/été; cat < ~/été; echo ~/ét*",
  ]),
  trial("revue2-emojis", "emojis : motifs, longueur, noms de fichiers (sans largeur de printf, `DIVERGENCES.md`)", [
    "X=🔑a🔑; echo ${X#🔑} ${X%?} ${#X} ${X#?} ${X##*a}", "> 🔑.txt; echo ?.txt 🔑*; echo [🔑]*", "printf '%s|%c|%.1s\\n' 🔑 🔑b 🔑b", "printf '%d\\n' \"'🔑\"",
    "echo {🔑,🎄}{1,2}", "IFS=🎄; Y=a🎄b; echo ${#Y}", "echo \"$X\" | cat -v",
  ]),
  trial("revue3-lire-et-ecrire", "fichier lu et écrit par la même ligne", [
    "echo a > f; cat f > f; cat f", "echo a > f; cat f >> f; cat f", "echo a > f; cat < f > f; cat f", "echo a > f; cat f | cat > f; cat f",
    "echo a > f; cat < f >> f; cat f", "echo a > f; cat f f >> f; cat f", "echo a > f; echo $(cat f) > f; cat f", "echo a > f; echo b $(cat f) >> f; cat f",
  ]),
  trial("revue3-boucle-qui-reecrit", "boucle qui réécrit le fichier qu'elle lit, script qui se réécrit", [
    "echo 1 2 > f; for i in $(cat f); do echo $i $i > f; cat f; done", "for i in 1 2; do cat f >> f; done; cat f",
    "for i in 1 2; do cat; echo $i >> f; done < f; cat f", saveFile("r.sh", ["echo 'echo réécrit' > ~/scripts/r.sh", "echo ancien"]),
    "bash scripts/r.sh; bash scripts/r.sh", saveFile("a.sh", ["echo 'echo ajouté' >> ~/scripts/a.sh", "echo fin"]), "source scripts/a.sh; source scripts/a.sh",
  ]),
  trial("revue4-mot-de-passe", "absent de l'historique, présent dans le journal, saisie vide comptée", [
    ...TO_ADMIN, "history", "sudo cat /etc/hosts", "", "history", "", ADMIN, "history", "exit", "!A", "history | cat -n", "echo !$",
  ]),
  trial("revue5-limite-puis-rechargement", "ligne arrêtée par une limite, puis page rechargée", [
    "cd logs; X=1; echo a > /tmp/avant; for i in {1..1001}; do echo $i > /tmp/i; done; echo b > /tmp/apres", reload,
    "pwd; echo $X; cat /tmp/i; cat /tmp/avant /tmp/apres", "for i in {1..999}; do echo $i > /tmp/i; done; for j in 1 2 3; do cd /srv; X=$j; done", reload,
    "pwd; echo $X; cat /tmp/i",
  ]),
  trial("revue5-journal-plein", "200 000 événements : la ligne s'arrête, puis tout est refusé sauf submit et hint", [
    ...repeat(5, FLOOD), "echo refusé", reload, "echo $i; pwd", "su admin", "echo a > /tmp/z; submit CYBERLAB{monde_d_essai}", hint, "hint", "submit non", "!!", "submit non > f", "submit non | cat", "X=1 submit non", "submit $X", "echo $?",
    saveFile("a.sh", ["echo a"]), "", "submit CYBERLAB{monde_d_essai}", reload, "true",
  ]),
  trial("revue5-journal-plein-en-saisie", "journal plein pendant une saisie de mot de passe : elle est refusée, Ctrl+C reste possible", [
    // 199 998 événements, un de plus pour `su`, un dernier pour le dossier `scripts`.
    ...repeat(4, FLOOD), flood(81), `: ${"> /tmp/a > /tmp/b ".repeat(14)}`, "su admin", saveFile("a.sh", ["echo a"]), ADMIN, reload, ADMIN, "", interrupt, reload, "whoami",
  ]),
];

export const FILE_SCENARIOS: Scenario[] = [...SAVED_FILES, ...WATCHES, ...CLOCK, ...REVIEW];
