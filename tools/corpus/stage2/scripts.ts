/** Scripts bash : lancement, arguments, erreurs situées, limites. */
import { saveFile, trial, type Scenario } from "../scenario";
import { passwordOf, TO_ADMIN } from "../trial/passwords";

/** Commandes internes qui arrêtent un script. */
const STOPPERS = [
  "set -x", "shift", "read x", "return 3", "local x=1", "declare x=1", "typeset x", "readonly x", "trap x EXIT", "eval echo", "exec pwd",
  "getopts a x", "let x=1", "wait", "mapfile x", "readarray x",
];

const RUNNING: Scenario[] = [
  trial("script-lancement", "bash f, sh f, ./f, chemin absolu, ~ : bit d'exécution exigé seulement sans bash", [
    "bash bin/sans-x.sh", "sh bin/sans-x.sh", "./bin/sans-x.sh", "./bin/modele.sh", "/home/recrue/bin/modele.sh", "cd /tmp; ~/bin/modele.sh; cd",
    "bin/modele.sh", "bash -- bin/modele.sh", "/bin/bash bin/modele.sh", "/usr/bin/sh bin/modele.sh", "cd bin; modele.sh; ./modele.sh",
  ]),
  trial("script-interpreteur", "première ligne #! : bash et sh seulement", [
    "./bin/par-sh.sh", "./bin/par-env.sh", "./bin/sans-entete.sh", "./bin/perl.pl", "bash bin/perl.pl", "./bin/options.sh", "bash bin/options.sh",
    "echo '#!' > bin/modele.sh; ./bin/modele.sh", "echo '#! /bin/bash' > bin/modele.sh; ./bin/modele.sh",
    "echo '#!/usr/bin/env perl -w' > bin/modele.sh; ./bin/modele.sh",
  ]),
  trial("script-introuvable", "absent, dossier, illisible, binaire : messages et codes de bash", [
    "./absent.sh", "bash absent.sh", "source absent.sh", "bash notes", "source notes", "bash bin/modele.sh/", "bash absent/", "bash /srv/secret.sh",
    "/srv/secret.sh", "source /srv/secret.sh", "./bin/binaire", "bash bin/binaire", ". bin/binaire", "bash ''", "bash vers-prive", "bash boucle-a",
  ]),
  trial("script-arguments", "$0, $1…, $#, \"$@\" et $*", [
    "bash bin/args.sh x 'y z'", "./bin/args.sh", "./bin/args.sh a b c d e f g h i j k", "source bin/args.sh s t", "source bin/args.sh",
    "bash -c 'echo $0 a reçu $1' essai bonjour", "bash -c 'echo $0 $# $1'", "bash -c 'echo $9 ${10} $10' z 1 2 3 4 5 6 7 8 9 dix",
    "IFS=,; bash -c 'IFS=,; echo \"$*\"; echo $*' z a b",
  ]),
  trial("script-parametres-vides", "\"$@\" vide, collé, dans une boucle sans liste", [
    saveFile("p.sh", ["printf '[%s]' \"$@\"; echo", "printf '[%s]' x\"$@\"y; echo", "printf '[%s]' $@; echo", "for a; do echo \"<$a>\"; done", "echo ${1:-rien} ${#1} ${1%b*} ${@:-aucun} ${#@}"]),
    "bash scripts/p.sh", "bash scripts/p.sh 'a b' c", "bash scripts/p.sh ''",
  ]),
  trial("script-processus-fils", "variables, cd, umask et exit d'un script ne ressortent pas", [
    saveFile("v.sh", ["X=1", "cd /tmp", "umask 077", 'echo "[$X] $(pwd) $(umask)"', "exit 3", "echo jamais"]),
    'bash scripts/v.sh; echo "code $? [$X] $(pwd) $(umask)"', "bash scripts/v.sh | cat; echo $?", "echo $(bash scripts/v.sh) $?",
    "bash scripts/v.sh && echo non || echo oui",
  ]),
  trial("script-environnement", "un script ne voit que les variables exportées", [
    saveFile("y.sh", ['echo "[$Y]"', "export Y=interne", "env"]), "Y=2; bash scripts/y.sh", "export Y; bash scripts/y.sh; echo $Y", "Z=3 bash scripts/y.sh",
    "Y=4 bash -c 'echo $Y'; echo $Y", "unset Y; bash -c 'echo [$Y] $? $HOME'",
  ]),
  trial("script-source", "source et . : dans le shell courant", [
    saveFile("s.sh", ["X=1", "cd /tmp", 'echo "arg:$1"', "false"]), "source scripts/s.sh a; echo $? $X; pwd", "cd; unset X", ". ./scripts/s.sh; echo $X",
    "source", ".", "cd; source -- scripts/s.sh b", "cd; source scripts/s.sh c > sortie; pwd; cat ~/sortie", "cd; source scripts/s.sh | cat; pwd",
  ]),
  trial("script-source-exit", "exit dans un fichier lu par source", [
    saveFile("fin.sh", ["echo a", "exit 4", "echo jamais"]), "source scripts/fin.sh; echo jamais", "echo $?", "source scripts/fin.sh | cat; echo suite",
    "bash -c 'source scripts/fin.sh; echo jamais'; echo $?", "cat scripts/fin.sh > /tmp/fin.sh", ...TO_ADMIN, ". /tmp/fin.sh; echo jamais", "echo $?",
  ]),
  trial("script-texte-sur-l-entree", "bash < f, cat f | bash, bash -", [
    "bash < bin/erreurs.sh", "cat bin/erreurs.sh | sh", "bash - < bin/modele.sh", "cat bin/args.sh | bash - a b", "echo 'cat; echo fin' | bash",
    "bash < /dev/null; echo $?", "bash < absent", "true | bash", "echo 'exit 7' | sh; echo $?",
  ]),
  trial("script-bash-c", "bash -c : erreurs, plusieurs lignes, options refusées", [
    "bash -c 'echo a; foo; echo b'", "bash -c 'cd /tmp; pwd'; pwd", "bash -c 'exit 5'; echo $?", "bash -c", "bash -c ''; echo $?",
    "bash -c 'echo a\necho $((1/0))\necho b'; echo $?", "bash -x bin/modele.sh", "bash --aide", "sh -e bin/modele.sh", "bash", "sh", "bash -", "echo a; bash",
    "bash -c 'bash'",
  ]),
  trial("script-entree-et-sorties", "redirections, tubes, entrée standard d'un script", [
    saveFile("o.sh", ["echo un", "echo deux >&2", "echo trois"]), saveFile("in.sh", ["cat -n", "cat -n"]), "bash scripts/o.sh > s 2>/dev/null; cat s",
    "bash scripts/o.sh 2>&1 | cat -n", "bash scripts/o.sh 2>&1 > s; cat s", "echo abc | bash scripts/in.sh", "bash scripts/in.sh < hotes.txt",
    "bash scripts/in.sh", "bash scripts/o.sh > nope/x; echo $?", "A=1 bash scripts/o.sh 2> /dev/null",
  ]),
  trial("script-interpreteurs-connus", "chaque écriture acceptée de la première ligne", [
    ...["/bin/bash", "/usr/bin/bash", "/bin/sh", "/usr/bin/sh", "/usr/bin/env bash", "/usr/bin/env sh"].flatMap((name) => [`echo '#!${name}\necho ok' > bin/modele.sh; ./bin/modele.sh`]),
    "echo '#!/usr/bin/env sh -e\necho non' > bin/modele.sh; ./bin/modele.sh", "echo '#!/usr/bin/sh -x\necho non' > bin/modele.sh; ./bin/modele.sh",
    "echo '#!bash\necho non' > bin/modele.sh; ./bin/modele.sh", "echo '#!/usr/local/bin/bash\necho non' > bin/modele.sh; ./bin/modele.sh",
  ]),
  trial("script-source-et-arguments", "source sans argument garde $1 et $# de l'appelant, avec argument non", [
    saveFile("lu.sh", ["echo \"lu $0 $1 $#\""]),
    saveFile("appelle.sh", ["source scripts/lu.sh", ". scripts/lu.sh x y z", "echo \"après $1 $#\"", "bash scripts/lu.sh"]), "bash scripts/appelle.sh un deux",
    "source scripts/appelle.sh un", "source scripts/lu.sh", "bash -c 'source scripts/lu.sh' zero un",
  ]),
  trial("script-umask-herite", "un script hérite de l'umask ; un shell ouvert par su ou sudo repart de 0022", [
    "umask 077; bash -c 'umask; echo a > /tmp/p'", ...TO_ADMIN, "umask", "cat /tmp/p", "exit", "umask; echo $(umask); umask | cat", "sudo -u admin -s", passwordOf("recrue"), "umask",
  ]),
];

const SYNTAX: Scenario[] = [
  trial("script-lignes", "commentaires, lignes vides, barre finale, boucle et texte sur plusieurs lignes", [
    saveFile("m.sh", [
      "#!/bin/bash", "# commentaire", "", "for i in 1 2 \\", "  3; do", '  echo "n$i"   # fin', "done", "echo \\", "  fin",
      'echo "deux', 'lignes" \'et', "trois'", "true &&", "  echo suite", "echo a |", "", "  cat -n",
    ]),
    "bash scripts/m.sh", saveFile("sans-fin.sh", "echo a\necho b"), "bash scripts/sans-fin.sh", saveFile("vide.sh", ""), "bash scripts/vide.sh; echo $?",
    saveFile("crlf.sh", "echo a\r\necho b\r\n"), "bash scripts/crlf.sh | cat -A",
  ]),
  trial("script-erreurs-situees", "message avec le nom du script et la ligne", [
    "./bin/erreurs.sh", "bash bin/erreurs.sh", "source bin/erreurs.sh", "bash bin/erreurs.sh 2>&1 | cat -n", "bash -c 'source bin/erreurs.sh'",
  ]),
  trial("script-lignes-des-erreurs", "ligne d'une commande dans une boucle, une substitution, une commande coupée", [
    saveFile("l.sh", ["for i in 1 2; do", "  foo$i", "  for j in a; do", "", "    bar", "  done", "done", "echo $(", "baz", ") a", "echo x \\", "  > nope/x", "true; toto", 'echo "a', 'b" > nope/y']),
    "bash scripts/l.sh",
  ]),
  trial("script-erreur-de-syntaxe", "les lignes d'avant sont exécutées, le script s'arrête, code 2", [
    saveFile("a.sh", ["echo a", "echo )", "echo b"]), saveFile("b.sh", ["echo a", 'echo "b', "echo c"]),
    saveFile("c.sh", ["echo a", "for i in 1; do", "echo b"]), saveFile("d.sh", ["echo a; echo b; |", "echo c"]),
    saveFile("e.sh", ["for i in 1; do", "  echo $i", "  ;;", "done"]), "bash scripts/a.sh; echo code $?", "bash scripts/b.sh; echo code $?",
    "bash scripts/c.sh; echo code $?", "bash scripts/d.sh; echo code $?", "source scripts/a.sh; echo code $?",
    "./bin/modele.sh; bash scripts/e.sh; echo code $?", "bash < scripts/a.sh",
  ]),
  trial("script-structures-refusees", "if, while, case, fonctions, tâches de fond", [
    saveFile("i.sh", ["echo a", "if true; then echo b; fi", "echo c"]), saveFile("w.sh", ["while true; do echo x; done"]),
    saveFile("f.sh", ["echo a", "salut() {", "  echo x", "}"]), saveFile("g.sh", ["echo a &", "echo b"]), saveFile("h.sh", ["cat <<FIN", "x", "FIN"]),
    "bash scripts/i.sh; echo $?", "bash scripts/w.sh", "bash scripts/f.sh", "bash scripts/g.sh", "source scripts/h.sh; echo $?",
  ]),
  trial("script-commandes-qui-l-arretent", "set, shift, read, local… arrêtent le script, pas l'invite", [
    saveFile("se.sh", ["echo a", "set -e", "echo b"]), saveFile("sh2.sh", ["echo $1", "shift", "echo $1"]), saveFile("r.sh", ["read x", "echo $x"]),
    "bash scripts/se.sh; echo $?", "bash scripts/sh2.sh a b", "echo hi | bash scripts/r.sh; echo suite", "source scripts/se.sh; echo suite",
    "set; shift; read x", "bash -c 'set; echo suite'", "bash -c 'echo a; eval echo b; echo c'", "bash -c 'for i in 1 2; do echo $i; exec x; done'",
    "bash -c 'echo $(shift; echo x) y'",
  ]),
  trial("script-developpement-impossible", "${X?} ou 1/0 arrête le script, la ligne continue", [
    saveFile("u.sh", ["echo a", "echo ${X?vide}", "echo b"]), saveFile("z.sh", ["echo $((1/0))", "echo b"]), "bash scripts/u.sh; echo apres $?",
    "bash scripts/z.sh; echo apres $?", "source scripts/u.sh; echo apres $?", "bash scripts/u.sh | cat",
  ]),
  trial("script-imbrique", "scripts qui en lancent d'autres : chemins, lignes, événements", [
    saveFile("dedans.sh", ["echo dedans $0 $1", "foo", "echo x > /tmp/dedans"]),
    saveFile("dehors.sh", ["bash scripts/dedans.sh 1", "source scripts/dedans.sh 2", "echo y > /tmp/dehors", "./bin/modele.sh"]),
    "bash scripts/dehors.sh a; echo z > /tmp/z", "source scripts/dehors.sh",
  ]),
  trial("script-evenements", "script_run et script_ended, même sur une erreur ou exit", [
    saveFile("bad.sh", ["echo a", "for x in; do"]), saveFile("quit.sh", ["exit 3"]), "./bin/modele.sh; bash bin/modele.sh; source bin/modele.sh",
    "bash scripts/bad.sh; bash scripts/quit.sh; source scripts/quit.sh", "bash -c 'echo a'; bash < bin/modele.sh", "bash absent.sh; ./bin/perl.pl",
    "bash bin/modele.sh > /dev/null | cat",
  ]),
  trial("script-jamais-interactif", "un script n'ouvre ni shell ni mot de passe", [
    saveFile("o.sh", ["su root", "sudo cat /etc/shadow", "sudo -i", "whoami", "sudo id"]), "bash scripts/o.sh", "source scripts/o.sh", "bash -c 'su admin'",
    "echo 'su admin' | sh",
  ]),
  trial("script-toutes-les-commandes-d-arret", "chaque commande interne non simulée qui changerait le déroulement",
    STOPPERS.map((command) => `bash -c 'echo a; ${command}; echo jamais'; echo $?`),
  ),
];

const LIMITS: Scenario[] = [
  trial("limite-scripts-imbriques", "un script qui se relance : 8 niveaux", [
    "./bin/tour.sh; echo jamais", "echo 'echo tour; source b.sh' > b.sh; source b.sh; echo jamais", "echo vivant",
    "echo 'echo tour; bash c.sh | cat' > c.sh; bash c.sh",
  ]),
  trial("limite-commandes-de-script", "10 000 commandes par ligne tapée, toutes boucles et tous scripts compris", [
    saveFile("feuille.sh", ["for i in 1 2 3 4 5; do", ...Array.from({ length: 40 }, () => "true;true;true;true;true"), "done"]),
    saveFile("arbre.sh", ["for i in {1..20}; do bash scripts/feuille.sh; done"]), "bash scripts/feuille.sh; echo $?", "bash scripts/arbre.sh; echo jamais",
    "echo vivant",
  ]),
  trial("limite-boucles-de-script", "tours de boucle comptés avec ceux de la ligne", [
    saveFile("l.sh", ["for i in {1..600}; do :; done", "echo fini"]), "bash scripts/l.sh; bash scripts/l.sh; echo jamais", "bash scripts/l.sh",
  ]),
  trial("limite-boucles-imbriquees", "32 boucles for les unes dans les autres", [
    saveFile("n32.sh", [...Array.from({ length: 32 }, () => "for a in b; do"), "echo au fond", ...Array.from({ length: 32 }, () => "done")]),
    saveFile("n33.sh", [...Array.from({ length: 33 }, () => "for a in b; do"), "echo au fond", ...Array.from({ length: 33 }, () => "done")]),
    "bash scripts/n32.sh", "bash scripts/n33.sh",
  ]),
  trial("limite-ligne-de-script", "4 096 caractères par ligne de script, aussi au milieu d'un texte", [
    "X=$(printf 'x%.0s' {1..1000}); echo \"echo avant\necho $X$X$X$X$X\necho jamais\" > a.sh; bash a.sh",
    "echo \"echo avant\necho 'début\n$X$X$X$X$X\nfin'\" > b.sh; bash b.sh",
    "Y=$X$X$X$X$(printf 'x%.0s' {1..91}); echo ${#Y}; echo \"echo $Y\" > c.sh; bash c.sh; echo $?", "echo \"echo ${Y}x\" > c.sh; bash c.sh",
    "bash -c \"echo $X$X$X$X$X\"",
  ]),
  trial("limite-taille-de-script", "100 000 caractères par script", [
    "X=$(printf '#%.0s' {1..1000}); for i in {1..100}; do echo -n $X; done > gros.sh; bash gros.sh", "echo -n '#' >> gros.sh; bash gros.sh; echo $?",
    "./gros.sh", "source gros.sh",
  ]),
  trial("limite-travail-de-la-ligne", "lire des scripts en boucle : la ligne s'arrête", [
    "X=$(printf '#%.0s' {1..999}); for i in {1..99}; do echo $X; done > b.sh; echo true >> b.sh", "for i in {1..500}; do bash b.sh; done; echo jamais",
    "for i in {1..5}; do bash b.sh; done; echo fini",
  ]),
  trial("limite-script-relu-sur-l-entree", "bash < f qui se relance : 8 niveaux", [
    "echo 'echo tour; bash < r.sh; echo jamais' > r.sh; bash < r.sh; echo jamais", "echo 'echo tour; cat t.sh | sh' > t.sh; cat t.sh | sh; echo jamais",
    "echo vivant",
  ]),
];

export const SCRIPT_SCENARIOS: Scenario[] = [...RUNNING, ...SYNTAX, ...LIMITS];
