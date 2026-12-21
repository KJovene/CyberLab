/** Exécution d'une ligne : listes, tubes, redirections, boucles, erreurs de syntaxe. */
import { reload, saveFile, trial, type Scenario } from "../scenario";
import { TO_ADMIN } from "../trial/passwords";

const LISTS: Scenario[] = [
  trial("liste-et-ou", "&&, || et ; de gauche à droite", [
    "false && echo non; echo oui", "false || echo secours", "true && echo a || echo b", "false && echo a || echo b", "true || echo a && echo b",
    "true && false || echo c && echo d", "cat absent && echo non || echo secours",
  ]),
  trial("liste-code-de-sortie", "code de la dernière commande exécutée", [
    "true; false", "false; true", "false && true", "true || false", "cat absent || true", "foo; true", "false;",
  ]),
  trial("liste-ordre-des-sorties", "sorties et erreurs dans l'ordre des commandes, regroupées", [
    "cat absent; echo x", "echo a; cat absent; echo b", "echo a; echo b; cat x; cat y", "cat mission.txt absent vide.txt", "echo -n a; echo b >&2; echo c",
  ]),
  trial("liste-evenements", "seules les commandes exécutées comptent", [
    "false && whoami; pwd", "true || foo", "echo a; echo a; echo a", "cat mission.txt; cat mission.txt; cat hotes.txt",
  ]),
  trial("ligne-sur-plusieurs-lignes", "retours à la ligne, barre finale, dans des guillemets", [
    "echo a\necho b", "echo a \\\n b", "echo 'a\nb'", 'echo "a\\\nb"', "\n\necho x\n", "for i in 1 2\ndo\necho $i\ndone", "echo a &&\necho b", "echo a |\ncat",
    "false\necho $?",
  ]),
  trial("commentaires", "# en début de mot seulement", ["echo a # b", "# rien", "echo a#b '#c' \\#d", "echo a;# b", "#", "echo $# #x", "echo a # b\necho c"]),
  trial("commande-inconnue", "nom absent, vide, chemin absent, dossier, fichier sans droit", [
    "foo", "foo --aide", "./absent", "bin/", "./bin", "notes/", "mission.txt", "./mission.txt", "/srv/prive/f", "''", "/bin/foo", "absent/", "mission.txt/",
    "bin/args.sh/",
  ]),
  trial("commande-par-chemin", "programme désigné par son chemin, ou script du monde à cet endroit", [
    "/usr/bin/cat notes/todo.txt", "/bin/cat notes/todo.txt", "/bin/echo a b", "../../usr/bin/id", "/usr/bin/whoami", "whoami", "/usr/sbin/cat vide.txt",
    "/usr/bin/cd /tmp", "/usr/local/bin/hint --help", "/usr/bin/[ 1 -eq 1 ]; echo $?",
  ]),
];

const PIPES: Scenario[] = [
  trial("tube-simple", "la sortie devient l'entrée ; code du dernier maillon", [
    "cat notes/todo.txt | cat", "echo a | cat -n | cat -E", "cat absent | cat", "false | true", "true | false", "foo | cat", "echo a | foo", "echo a | true",
    "cat | cat", "printf 'a\\nb' | cat -b - vide.txt",
  ]),
  trial("tube-sous-shells", "chaque maillon est un sous-shell", [
    "cd /tmp | cat", "pwd", "cd /nope | cat", "X=1 | cat; echo [$X]", "echo a | X=2; echo [$X]", "umask 077 | cat; umask", "exit 3 | cat; echo $?",
    "echo a | exit 4; echo $?", "export Q=1 | true; echo [$Q]",
  ]),
  trial("tube-erreurs", "les erreurs vont à l'écran, sauf 2>&1", [
    "cat absent 2>&1 | cat -n", "cat absent | cat -n", "cat absent mission.txt 2>&1 | cat -n", "echo ${Z:?y} | cat; echo apres", "echo a >&2 | cat -n",
    "cat absent 2>/dev/null | cat",
  ]),
  trial("tube-et-listes", "tubes dans une liste, dans une boucle, avec des affectations", [
    "echo a | cat; echo b | cat", "true | false || echo c", "for i in b a; do echo $i; done | cat -n", "echo x | for i in 1 2; do cat; done",
    "A=1 env | cat -n", "echo a | A=2 cat", "echo a > f | cat; cat f",
  ]),
  trial("tube-entree-partagee", "entrée commune à une liste : seule la première commande lancée la reçoit", [
    "echo x | bash -c 'true; cat'", "echo x | bash -c 'cat; cat'", "echo x | for i in 1; do echo $i; cat; done", "echo x | for i in 1 2; do cat; cat; done",
    "bash -c 'true; cat' < notes/todo.txt", "echo x | bash -c 'cat | cat; cat'", "echo x | bash -c 'false && cat; cat'", "echo x | bash -c 'X=1; cat'",
    "echo x | bash -c 'echo $(cat); cat'", saveFile("e.sh", ["true", "cat"]), saveFile("e2.sh", ["cat", "cat"]),
    "echo x | bash scripts/e.sh; echo x | bash scripts/e2.sh", "echo x | source scripts/e.sh; cat < hotes.txt | source scripts/e2.sh",
    "bash scripts/e.sh < hotes.txt; echo x | sh -c 'bash scripts/e2.sh'",
  ]),
];

const REDIRECTIONS: Scenario[] = [
  trial("redir-ecrire", "> crée ou vide, >> ajoute, < lit", [
    "echo x > f; echo y >> f; cat f", "cat < f", "echo z > f; cat f", "> f; cat f", "echo x >> neuf; cat neuf", "cat mission.txt > copie.txt; cat < copie.txt",
    "echo a>g; cat g", "> f echo devant; cat f", "echo a > f b; cat f", "echo 2> f; echo 2 > f; cat f",
  ]),
  trial("redir-erreurs", "2>, 2>>, 2>&1, &>, &>>, >&fichier", [
    "cat absent 2> e; cat e", "cat autre 2>> e; cat e", "cat mission.txt absent > f 2>&1; cat f", "cat absent mission.txt &> g; cat g",
    "echo suite &>> g; cat g", "cat mission.txt absent >& h; cat h", "echo erreur >&2", "cat absent 2>&1", "foo 2> e; cat e",
  ]),
  trial("redir-ordre", "l'ordre des redirections compte", [
    "cat absent 2>&1 > f", "cat f", "cat absent > f 2>&1", "cat f", "echo a > f > g; cat f; cat g", "echo b 1>&2 2>/dev/null", "echo c 2>/dev/null >&2",
    "cat 2>/dev/null < absent", "cat < absent 2>/dev/null", "cat 2>e < absent; cat e", "cat < mission.txt < hotes.txt",
  ]),
  trial("redir-dev-null", "/dev/null, aussi par un lien ; un lien cassé est créé", [
    "echo a > /dev/null; echo b", "cat absent 2>/dev/null", "cat < /dev/null", "cat /dev/null", "echo a > nul; cat nul", "echo a >> ./nul; cat < nul",
    "echo a > casse; cat absent", "cat casse", "echo b > boucle-a", "echo c > lien; cat mission.txt",
  ]),
  trial("redir-dev-fd", "/dev/stdout, /dev/stderr, /dev/fd/N, /dev/stdin", [
    "echo a > /dev/stderr", "echo a > /dev/fd/2", "cat absent 2>/dev/stdout | cat -n", "cat absent 2>/dev/fd/1", "echo a 2>/dev/null >/dev/stderr",
    "echo a >> /dev/stdout", "echo a > /dev/stdin", "echo a | cat < /dev/stdin", "echo a | cat /dev/stdin", "echo a > /dev/tty0", "cat < /dev/fd/0",
  ]),
  trial("redir-impossible", "la commande n'est pas lancée, code 1", [
    "cat < absent", "echo a > nope/x; echo suite", "echo a > mission.txt/x", "whoami > notes", "echo a > notes/", "echo a > neuf/", "echo a > mission.txt/",
    "cat < notes", "cat < mission.txt/", "cat < /srv/prive/f", "echo a > /etc/x", "echo a >> /etc/hosts", "echo a > /srv/ferme/x", "echo a > ''", "cat < ''",
  ]),
  trial("redir-ambigue", "cible vide ou multiple", [
    "echo a > $NOPE", 'L="a b"; echo a > $L', 'echo z > "$L"; cat "a b"', "echo a > {x,y}", "echo a 2>&x", "cat < $NOPE", "echo a >& $NOPE",
    "echo a > $(echo f); cat f", "echo a > ~/t1; cat t1",
  ]),
  trial("redir-non-simulees", "descripteurs et opérateurs non simulés", [
    "cat << FIN", "cat <<< texte", "cat <& 3", "cat <> f", "echo a 3> f", "echo a 0> f", "cat 2< f", "echo a >&3", "echo a >&-", "echo a 1>&1 2>&2",
    "echo a >| f; cat f", "echo a |& cat", "echo a 12> f",
  ]),
  trial("redir-seule", "une redirection sans commande, avec une affectation", [
    "> vide", "cat vide", "< mission.txt", "< absent", "A=1 > fichier; echo $A; cat fichier", "A=2 < absent; echo $A", "2>&1", "A=$(echo x) > f; echo $A",
  ]),
  trial("redir-evenements", "un événement par ouverture : créé, réécrit, complété, lu", [
    "echo a > f", "echo b > f", "echo c >> f", "echo -n >> f", ">> f", ">> neuf", "cat < f > /dev/null", "echo a > f > g",
    "for i in 1 2; do echo $i >> f; done", "cat absent 2> e", "true > lien",
  ]),
  trial("redir-umask", "droits des fichiers créés", [
    "umask 077; echo prive > /tmp/p; umask 022; echo ouvert > /tmp/o", ...TO_ADMIN, "cat /tmp/p", "cat /tmp/o", "echo x >> /tmp/o", "test -r /tmp/p; echo $?",
    "umask 0; echo tous > /tmp/t", "exit", "echo recrue >> /tmp/t; cat /tmp/t",
  ]),
  trial("redir-ecriture-refusee", "fichier plein pendant l'écriture", [
    "printf '%0262144d' 7 > plein; echo $?", "echo x >> plein", "printf x >> plein", "echo -n >> plein; echo $?", "printf '%0262145d' 7 > trop; echo $?",
    "test -s trop; echo $?", "printf '%0262145d' 7 > trop 2>/dev/null; echo $?", "cat plein plein > trop", "foo 2>> plein; echo $?", "test a -gt 1 2>> plein; echo $?", "for i in 1 2; do echo $i; done >> plein",
  ]),
];

const LOOPS: Scenario[] = [
  trial("boucle-simple", "mots, motifs, substitutions, liste vide", [
    "for i in 1 2 3; do echo n$i; done", "for f in logs/*.log; do cat -n \"$f\"; done", "for h in $(cat hotes.txt); do echo \"hôte $h\"; done",
    "for a in $VIDE; do echo jamais; done; echo $?", "for i in; do echo jamais; done", "for i in {1..3} x 'y z'; do echo \"<$i>\"; done",
    "for a do echo $a; done", "for i in 1 2; do bash; done < bin/modele.sh", "cat bin/modele.sh | for i in 1; do bash; done",
  ]),
  trial("boucle-etat", "variable gardée, code de sortie, imbrication", [
    "for v in un deux; do :; done; echo $v", "for a in 1; do false; done; echo $?", "for a in 1 2; do for b in x y; do echo $a$b; done; done",
    "for i in 1 2; do cd /tmp; done; pwd", "i=0; for i in a; do echo $i; done; echo $i", "for i in 1 2; do i=x; echo $i; done",
  ]),
  trial("boucle-redirections", "sortie redirigée, dans un tube, entrée lue une seule fois", [
    "for x in 1 2; do echo $x; done > f; cat f", "for x in b a; do echo $x; done | cat -n", "for f in mission.txt absent; do cat $f; echo; done",
    "for i in 1 2; do cat; done < hotes.txt", "echo un | for i in 1 2; do cat -n; done", "for i in 1; do echo a; done > nope/x; echo $?",
    "for i in 1; do cat absent; done 2>&1 | cat -n", "for i in 1 2; do echo $i; done >> f 2>&1; cat f",
  ]),
  trial("boucle-exit", "exit dans une boucle, dans un maillon", [
    "for i in 1 2; do echo $i; exit; done; echo jamais", "for i in 1 2; do echo $i; exit; done | cat; echo suite",
    "echo $(for i in 1 2; do echo $i; exit 5; done); echo $?", "for i in 1 2; do echo ${Z:?stop}; done; echo jamais",
  ]),
  trial("boucle-syntaxe", "boucles mal écrites", [
    "for", "for i", "for i in 1 2", "for i in 1 2; do", "for i in 1; do echo a", "for i in 1; do; done", "for i in 1; done", "for 1a in 1; do echo; done",
    'for "i" in 1; do echo $i; done', "for i in 1; do echo a; done echo b", "for i in 1 do echo a; done", "done", "do", "for i in a; do echo $i; done; done",
    "for i in (a); do echo; done", "for i in 1; do echo a; done > ",
  ]),
];

const SYNTAX: Scenario[] = [
  trial("syntaxe-erreurs", "jeton inattendu, fin inattendue", [
    "|", "| cat", "cat |", "echo a | | cat", ";", ";;", "echo a;; echo b", "&& echo", "echo a &&", "|| true", "echo >", "echo > ;", "echo a > > b", "echo a ||",
    ")", "echo a )", "echo a (b)", "< ",
  ]),
  trial("syntaxe-non-simulee", "tâches de fond, sous-shells, mots-clés, fonctions : rien n'est exécuté", [
    "cd /tmp &", "cd /tmp & echo a", "cd /tmp; (pwd)", "cd /tmp; if true; then echo a; fi", "cd /tmp; while true; do echo a; done", "until x",
    "case a in a) echo;; esac", "function f { echo; }", "f() { echo a; }", "{ echo a; }", "! true", "[[ a = a ]]", "time pwd", "coproc a",
    "select x in a; do echo; done", "pwd", "echo if while { } ! [[ function",
  ]),
  trial("syntaxe-guillemets-ouverts", "guillemet, substitution ou accolade jamais fermés, après un opérateur", [
    'cat a | "b', "echo 'a", "echo a; echo `b", 'echo "a$(b', "echo a > 'f", "echo \"${A\"", "echo a\\",
  ]),
  trial("syntaxe-jamais-executee", "une erreur de syntaxe empêche toute la ligne", [
    "echo a > trace; echo b |", "cat trace", "echo a > trace; echo 'b", "cat trace", "X=1; for", "echo [$X]", "history",
  ]),
  trial("limite-imbrication-de-guillemets", "guillemets et substitutions : 64 niveaux lus", [
    `echo ${"$(echo ".repeat(8)}x${")".repeat(8)}`, `echo avant; echo ${"$(echo ".repeat(9)}x${")".repeat(9)}; echo jamais`,
    `echo ${"${A:-".repeat(60)}x${"}".repeat(60)}`, `echo ${"${A:-".repeat(66)}x${"}".repeat(66)}`,
  ]),
  trial("syntaxe-boucles-et-mots-cles", "jeton fautif après for, in, done, et mot-clé après une affectation", [
    "for ;", "for i in 1 > f", "for i > f", "for i in a; do echo; done > ;", "for i in a; do echo; done >", "X=1 if", "> f if", "X=1 for i in a",
    "for i; do echo; done", "for i\ndo echo; done", "for i in 1 2 do", "for $X in a; do echo; done", "for i in a; do echo $i; done | cat; done",
  ]),
];

const LIMITS: Scenario[] = [
  trial("limite-accolades", "1 000 mots par mot, 64 niveaux, 256 groupes", [
    "echo {1..5000}; echo jamais", "echo {1..40}{1..40}", "echo {1..1001}", `echo ${"{a,".repeat(64)}b${"}".repeat(64)}`,
    `echo ${"{a,".repeat(65)}b${"}".repeat(65)}`, `echo ${"{1..1}".repeat(65)}`, 'printf "echo %s" "$(printf "{1..1}%.0s" {1..257})" > g.sh; bash g.sh',
  ]),
  trial("limite-mots", "4 096 mots par commande", [
    "Y='a '; for i in {1..12}; do Y=$Y$Y; done; X=${Y%a }; echo $X > /dev/null; echo $?", "echo $X b > /dev/null; echo jamais", "for i in $Y b; do :; done",
    "Z=$(printf '%05000d' 0); IFS=0; echo $Z > /dev/null",
  ]),
  trial("limite-boucles", "1 000 tours par ligne, toutes boucles comprises", [
    "for i in {1..1000}; do :; done; echo ok", "for i in {1..100}; do for j in {1..100}; do :; done; done; echo jamais",
    "for i in {1..600}; do :; done; for i in {1..600}; do :; done; echo jamais", "echo $i",
    "echo $(for i in {1..999}; do :; done; echo a); for i in 1 2; do echo $i; done",
  ]),
  trial("limite-caracteres", "1 Mio de caractères par commande développée", [
    "X=$(printf '%01000000d' 0); echo ${#X}", "echo $X $X > /dev/null; echo jamais", "echo {1..100}$X > /dev/null", "Y=$X$X; echo jamais", "echo ${#Y}",
    "cat < /dev/null > ${X}",
  ]),
  trial("limite-motifs-de-valeur", "motif quelconque : 4 096 caractères et un travail borné", [
    "X=$(printf '%04096d' 0); echo ${#X}; Y=${X##*[z]}; echo ${#Y}", "X=${X}0; echo ${X##*[z]}; echo jamais", "Y=${X%%0*}; echo [$Y] ${X##*0}",
    "Y=$(printf '%02000d' 0); for i in {1..1000}; do : ${Y##*[z]}; done; echo jamais",
  ]),
  trial("limite-motifs-de-chemins", "1 000 chemins trouvés par un motif", [
    "for i in {1..1000}; do > /tmp/f$i; done", "> /tmp/f0", "echo /tmp/f1 /tmp/f1?0", "echo /tmp/f*; echo jamais", "cd /tmp; echo f*[!0] > /dev/null; echo $?",
  ]),
  trial("limite-sortie", "sortie d'une ligne coupée à 1 Mio, dans un tube aussi", [
    "X=$(printf '%0200000d' 0)", "for i in 1 2 3 4 5 6; do printf %s $X; done", "for i in 1 2 3 4 5 6; do printf %s $X >&2; done",
    "for i in 1 2 3 4 5 6; do printf %s $X; done | cat", "echo ok",
  ]),
  trial("limite-commandes-journalisees", "10 000 événements command_run gardés par partie, les autres événements ensuite", [
    `for i in {1..1000}; do ${"true; :; ".repeat(6)}done`, "foo; whoami", "echo a > f", "cat f; foo", reload, "echo b >> f; history",
  ]),
];

export const EXECUTION_SCENARIOS: Scenario[] = [...LISTS, ...PIPES, ...REDIRECTIONS, ...LOOPS, ...SYNTAX, ...LIMITS];
