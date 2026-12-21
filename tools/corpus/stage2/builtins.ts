/** Commandes du shell : cd, variables, test, echo, printf, umask, history, type, which, clear… et leur aide. */
import { trial, type Scenario } from "../scenario";

/** `test …` puis `[ … ]` ne diffèrent que par leur nom : une expression sur deux passe par chacun. */
const tests = (...expressions: string[]) => expressions.map((e, i) => (i % 2 === 0 ? `test ${e}; echo $?` : `[ ${e} ]; echo $?`));

const SHELL: Scenario[] = [
  trial("cmd-cd", "chemin, cd seul, cd -, cd --, dossier vide", [
    "cd -", "cd /tmp; cd -", "echo $PWD $OLDPWD", "cd -; pwd", "cd", "cd notes; pwd; cd ..; pwd", "cd ./logs/../notes; pwd", "cd -- /srv; pwd", "cd ''; pwd", "cd /tmp; cd ''; echo $PWD $OLDPWD",
    "cd /; pwd; cd //srv//partage/; pwd", "cd ~/raccourci; pwd; cd ..; pwd", "cd /../..; pwd",
  ]),
  trial("cmd-cd-erreurs", "absent, fichier, droits, options, trop d'arguments", [
    "cd /nope", "cd mission.txt", "cd a b", "cd -P", "cd /srv/prive", "cd /root", "cd boucle-a", "cd casse", "unset HOME; cd", "HOME=; cd; pwd",
    "HOME=/nope; cd", "OLDPWD=/nope; cd -", "cd /srv/ferme; pwd",
  ]),
  trial("cmd-pwd-whoami", "options et arguments en trop", ["pwd", "pwd -P", "pwd -L", "pwd x", "pwd -- -x", "whoami", "whoami x", "PWD=/x; pwd; echo $PWD"]),
  trial("cmd-invite", "l'invite suit le dossier courant : ~, sous-dossier, nom qui commence pareil", [
    "cd notes", "cd /home", "cd /home/recrue/t/a-b", "cd ~", "HOME=/srv", "cd /srv/partage", "cd /home/recrue",
  ]),
  trial("cmd-export", "export : valeur, sans valeur, +=, liste, noms invalides", [
    "export A=b; env", "X=1; export X; export X+=2; echo $X", "export NEUF; export", "export 1a=b", "export B=1 'a b=2' C=3; echo $B$C", "export -p",
    "export -n A", "export -- D='x \"y\" $z `v` \\'; export", "export =x", "export A=1=2; echo $A",
  ]),
  trial("cmd-unset", "unset : variable, plusieurs, noms invalides, options", [
    "A=1; B=2; unset A B; echo [$A$B]", "export C=1; unset C; env", "unset 1a", "unset absent; echo $?", "unset -v HOME; echo [$HOME] ~", "unset -f x", "unset",
    "unset PATH; which cat; cat vide.txt; echo $?",
  ]),
  trial("cmd-env-set", "env avec arguments, set : non simulés", ["env", "env A=1 pwd", "env -i", "set", "set -e", "set a b", "env x | cat", "A=été env"]),
  trial("cmd-true-false", "true, false et : ignorent leurs arguments", [
    "true a b; echo $?", "false --help; echo $?", ": $(echo effet >&2) ${N:=1}; echo $? $N", "true --help", ": > vide2; cat vide2",
  ]),
  trial("cmd-umask", "affichage octal et symbolique, changement, erreurs", [
    "umask; umask -S; umask -p", "umask 077; umask", "umask 999", "umask u=rwx,g=rx,o=; umask", "umask -S 027", "umask g+rw; umask", "umask 7; umask",
    "umask 1777", "umask 08", "umask x", "umask -x", "umask u=g; umask", "umask 0 1; umask", "umask a-w,o+r; umask -S",
  ]),
  trial("cmd-history", "numéros, history n, lignes en erreur, options refusées", [
    "echo a", "", "echo 'b", "history", "history 2", "history 0", "history 99", "history x", "history -c", "history 1 2", "history | cat -n",
    "echo a; history 1",
  ]),
  trial("cmd-clear", "clear vide l'écran, sauf dans un fichier ou un tube", [
    "echo avant; cat absent; clear; echo apres", "clear", "clear > f; cat -v f", "clear | cat -v", "clear -x", "clear; clear; foo", "echo a; clear; false",
    "clear 2>/dev/null; echo b",
  ]),
  trial("cmd-type", "mot-clé, commande interne, programme, fichier du monde", [
    "type cd echo cat for", "type -t if cd cat outil absent", "type -a echo cat true", "type -p cat cd; echo $?", "type -P echo; echo $?", "type absent",
    "type -x cat", "type outil /usr/bin/cat ./bin/modele.sh bin/sans-x.sh", "type", "type -- -x", "type -f cd", "type read '[' source bash",
  ]),
  trial("cmd-which", "chemins dans PATH", [
    "which cat id curl submit", "which -a cat outil", "which cd; echo $?", "which absent cat; echo $?", "which", "which -s cat; echo $?", "which -z cat",
    "PATH=/home/recrue/bin:$PATH; which modele.sh cat", "PATH=bin::.; which modele.sh sans-x.sh; echo $?", "which ./bin/modele.sh /bin/cat bin/absent",
    "PATH=/nope; which cat; type cat; cat vide.txt; echo $?", "outil",
  ]),
  trial("cmd-id", "id et ses options, autres comptes", [
    "id", "id -u; id -un; id -g; id -gn", "id -G; id -Gn; id -nG", "id admin", "id -un admin; id -Gn stagiaire", "id personne", "id -n", "id -x",
    "id recrue admin", "id root; id www-data; id appli", "id -u personne",
  ]),
  trial("cmd-exit", "exit à l'invite de sa machine, code, arguments", [
    "exit", "false; exit", "echo $?", "exit 3 && echo b", "echo $?", "exit 256; echo jamais", "exit -1", "exit abc", "exit 1 2; echo suite $?",
    "echo $(exit 300) $?; X=$(exit 300); echo $?", "exit +5",
  ]),
  trial("cmd-umask-lettres", "X, s, t, copie d'une classe, -w, plusieurs clauses", [
    "umask u=rwX,g=X,o=; umask", "umask 022; umask +s; umask; umask g+s,o+t; umask", "umask 027; umask g=u; umask; umask o=g; umask",
    "umask 022; umask -w; umask", "umask 022; umask -rwx; umask", "umask 077; umask ug+rx,o=u; umask -S", "umask 022; umask u-x+rw,a=r; umask",
    "umask 022; umask =; umask", "umask u+; umask", "umask u=rwz", "umask ,",
  ]),
  trial("limite-noms-cherches", "64 noms au plus pour which et type", [
    "N=$(printf 'cat %.0s' {1..64}); which $N | cat -n; echo $?", "which $N id", "type -t $N | cat -n", "type $N id; echo $?",
  ]),
  trial("cmd-exit-grands-nombres", "18 chiffres au plus", [
    "exit 999999999999999999", "exit -999999999999999999", "exit 1234567890123456789", "exit 0000000000000000000000001", "exit ''", "exit ' 3'", "exit 3.5",
  ]),
  trial("rappel-avec-clear", "ligne rappelée qui efface l'écran : elle n'est pas affichée avant sa sortie", ["echo a; clear; echo b", "!!", "clear", "!!", "echo x; !clear", "!e"]),
];

const TESTS: Scenario[] = [
  trial("test-fichiers", "existence, type, taille, liens, périphérique", tests(
    "-e mission.txt", "-e absent", "-f mission.txt", "-f notes", "-d notes", "-d raccourci", "-L lien", "-h casse", "-e casse", "-L mission.txt",
    "-s mission.txt", "-s vide.txt", "-c /dev/null", "-f nul", "-p mission.txt", "-S notes", "-b nul", "-a mission.txt", "-e ''",
  )),
  trial("test-droits", "lecture, écriture, exécution, propriétaire, bits spéciaux", tests(
    "-r mission.txt", "-w /etc/hosts", "-x bin/modele.sh", "-x bin/sans-x.sh", "-x notes", "-r /srv/partage/secret.txt", "-r /srv/prive/f", "-r /srv/secret.sh",
    "-x /srv/secret.sh", "-O mission.txt", "-O /etc", "-G mission.txt", "-G /srv/depot", "-u /usr/local/bin/setuid", "-g /usr/local/bin/setgid",
    "-u mission.txt", "-k /tmp", "-k notes", "-w /srv/depot",
  )),
  trial("test-dates-et-inodes", "-nt, -ot, -ef", [
    "echo > neuf",
    ...tests(
      "neuf -nt mission.txt", "mission.txt -nt neuf", "mission.txt -nt absent", "absent -nt mission.txt", "notes/todo.txt -ot mission.txt",
      "neuf -ot neuf", "absent -ot mission.txt", "lien -ef mission.txt", "neuf -ef mission.txt", "absent -ef absent",
    ),
    "echo a >> mission.txt; [ mission.txt -nt neuf ]; echo $?",
  ]),
  trial("test-chaines-et-nombres", "égalité, ordre, vide, entiers 64 bits", tests(
    "a = a", "a == b", "a != b", "a \\< b", "é \\> z", "-z ''", "-n ''", "-n a", "abc", "''", "2 -eq 02", "' 3 ' -eq 3", "-5 -lt +4", "2 -le 2", "3 -gt 2",
    "2 -ge 3", "1 -ne 1", "9223372036854775807 -gt 0", "10 \\> 9",
  )),
  trial("test-combinaisons", "!, -a, -o, parenthèses, nombre d'arguments", tests(
    "! -e absent", "! a", "! ''", "-e mission.txt -a -d notes", "-e absent -o -d notes", "\\( -e absent -o -d notes \\) -a a = a", "\\( a \\)",
    "! \\( a = b \\)", "! ! a", "! ! ! a", "a -a ''", "'' -o b", "! a -a b", "\\( '' \\) -o \\( x \\)", "-a", "-f", "! ", "= = =", "-n = x",
  )),
  trial("test-erreurs", "opérateur manquant, entier invalide, crochet absent", [
    "[ ]; echo $?", "test; echo $?", "test abc -gt 1", "test 9223372036854775808 -gt 1", "[ 1 -eq 1", "[ a b ]", "[ a -x b ]", "[ a = ]", "[ \\( a ]",
    "[ \\( a = b -a c ]", "[ a = a b ]", "[ 1 -eq '' ]", "[ -t 0 ]", "[ -N f ]", "[ a -a b c ]", "[ -e a -a ]", "test --help; echo $?", "[ a = b -o ]",
  ]),
  trial("limite-test-imbrication", "64 niveaux de ! et de parenthèses", [
    "N=$(printf '! %.0s' {1..60}); [ $N 1 ]; echo $?", "N=$(printf '! %.0s' {1..70}); [ $N 1 ]; echo $?", "A=$(printf '1 -a %.0s' {1..900}); [ $A 1 ]; echo $?",
  ]),
  trial("test-quatre-arguments", "règles selon le nombre d'arguments", [
    "[ \\( ! a \\) ]; echo $?", "[ \\( -e hotes.txt \\) ]; echo $?", "[ \\( -f = \\) ]; echo $?", "[ \\( a b \\) ]; echo $?", "[ ! \\( = \\( ]; echo $?",
    "[ \\( -z '' ]; echo $?", "[ a = b -a c = ]; echo $?", "[ a -o -f ]; echo $?",
    "[ -f -a -f ]; echo $?", "[ ! a = b ]; echo $?", "[ ! -e absent ]; echo $?", "[ ! ! ]; echo $?", "[ \\( = \\( ]; echo $?", "[ \\( \\) ]; echo $?",
    "[ ! \\( a \\) ]; echo $?", "[ -n a -a ! -z a ]; echo $?", "[ a = a -o ! ]; echo $?", "[ '' -a '' -o a ]; echo $?", "[ a -o '' -a '' ]; echo $?",
  ]),
];

const PRINTING: Scenario[] = [
  trial("cmd-echo", "options -n, -e, -E, combinées, arguments vides", [
    "echo", "echo -n a", "echo -e 'a\\tb\\\\c'", "echo -ne 'x\\n'", "echo -E 'a\\tb'", "echo -eE 'a\\tb'; echo -Ee 'a\\tb'", "echo -x -n", "echo -- a",
    "echo '' a ''", "echo -nx", "echo - a", "echo a -n",
  ]),
  trial("cmd-echo-echappements", "séquences de echo -e", [
    "echo -e 'a\\cb'; echo suite", "echo -e '\\0101\\101\\x41\\u00e9\\U0001F511'", "echo -e '\\a\\b\\e\\f\\r\\v' | cat -v", "echo -e 'a\\' '\\q\\\"'",
    "echo -e '\\x' '\\xzz' '\\u'", "echo -e '\\0' | cat -v", "echo $'\\t'x\"\\t\"'\\t'", "echo -e '\\0400\\xff'",
  ]),
  trial("cmd-printf-base", "texte, réutilisation du format, arguments manquants", [
    "printf '%s-%d\\n' a 4", "printf '%s\\n' a b c", "printf '%s %s\\n' a b c", "printf '%d %s|\\n'", "printf 'sans fin'", "printf '%%|%c|%c\\n' xyz ''",
    "printf '%b' 'a\\tb\\n'", "printf '%b|%s\\n' 'x\\cy' z", "printf 'a\\cb'; echo", "printf '%s'", "printf ''", "printf -- '-%s\\n' a", "printf 'x\\n' a b",
  ]),
  trial("cmd-printf-largeurs", "largeur, précision, drapeaux", [
    "printf '[%5s|%-5s|%.2s|%5.1s]\\n' ab ab abc abc", "printf '[%5s|%-5s]\\n' été été", "printf '[%05d|%+d|% d|%-5d|%5d]\\n' 42 42 42 42 -42",
    "printf '[%.3d|%.0d|%5.3d]\\n' 5 0 7", "printf '[%*s|%-*s|%.*f]\\n' 4 a 4 b 1 2.55", "printf '[%*s]\\n' -4 a",
    "printf '[%#x|%#o|%#X|%x|%X|%o]\\n' 255 8 255 255 255 8", "printf '%5%|%-3c|\\n' x",
  ]),
  trial("cmd-printf-entiers", "bases, codes de caractères, hors limites, invalides", [
    "printf '%d %d %d %d\\n' 010 0x1F +5 \"'a\"", "printf '%u %x %o\\n' -1 -1 -1", "printf '%d\\n' 99999999999999999999",
    "printf '%d\\n' -99999999999999999999", "printf '%u\\n' 18446744073709551615", "printf '%d\\n' abc", "printf '%d|%d|%d\\n' 3.5 12abc ''",
    "printf '%d\\n' \"'é\" '\"' ' 7'", "printf '%i %d\\n' 08 0x", "printf '%d %d\\n' 1 x 3",
  ]),
  trial("cmd-printf-virgule", "%f, %e, %g : arrondi exact du nombre", [
    "printf '%.0f %.0f %.1f %.2f %.0e|\\n' 2.5 3.5 0.25 0.125 25", "printf '%g %g %g %G %e %#g %+.3f\\n' 1e20 100000 0.0001 1e-10 0 1 3.14159",
    "printf '%f %f %g %F\\n' inf -inf nan inf", "printf '%f %f\\n' abc 0x10", "printf '%.20f %.30g\\n' 0.1 0.1", "printf '%08.3f|%-9.2f|%+f\\n' -3.14159 2 0",
    "printf '%.3f\\n' 1e22 -0 .5 5.", "printf '%.40f\\n' 1e-30",
  ]),
  trial("cmd-printf-erreurs", "format invalide, option, sans argument", [
    "printf", "printf '%z\\n' a", "printf 'a%' b", "printf '%d %q\\n' x y", "printf -v x a", "printf --", "printf '\\x41\\102\\e[0m\\q\\n' | cat -v",
    "printf '%5'", "printf '%s\\n' \"$(printf 'a\\nb')\"",
  ]),
  trial("cmd-printf-combinaisons", "précision et drapeaux ensemble, * négatif, signes devant une base", [
    "printf '[%05.3d|%-05d|%+05d|% 05d|%+.2d]\\n' 7 7 7 7 7", "printf '[%.0g|%#.0g|%.0e|%#.0f|%g|%g]\\n' 15 15 15 15 1e15 1e5",
    "printf '[%.*d|%.*s|%.*f]\\n' -2 5 -1 abc -3 1.5", "printf '%d %d %d %x\\n' -0x1F -010 +0x1f -0x1",
    "printf '[%#5x|%#05x|%-#5x|%#.4x|%#x|%#o]\\n' 10 10 10 10 0 0", "printf '[%5c|%-5c|%.0s|%5b]\\n' ab ab ab 'a\\tb'",
    "printf '[%i|%u|%X|%E|%G]\\n' -5 5 254 12345.678 1e-10", "printf '[%+5.1f|%-8.2e|% f|%08.2f]\\n' 1 1 1 -1", "printf '%d\\n' 0xG 08 1e3",
  ]),
];

/** Aide courte de chaque commande de l'étape (`echo`, `test`, `[`, `true`, `false` et `:` n'en ont pas). */
const HELP: Scenario[] = [
  trial("aide-commandes-internes", "nom --help des commandes du shell", [
    "cd --help", "export --help", "unset --help", "set --help", "umask --help", "history --help", "type --help", "exit --help", "source --help", ". --help",
    "pwd --help", "printf --help", "kill --help",
  ]),
  trial("aide-programmes", "nom --help des programmes", [
    "bash --help", "sh --help", "su --help", "sudo --help", "ps --help", "id --help", "whoami --help", "which --help", "clear --help", "env --help",
  ]),
  trial("aide-ailleurs", "--help ailleurs qu'en premier argument, par sudo, dans un tube", [
    "echo --help", "cd /tmp --help", "id admin --help", "sudo id --help", "pwd --help | cat -n", "bash -c 'cd --help' > a.txt; cat a.txt", ": --help; echo $?",
  ]),
];

export const BUILTIN_SCENARIOS: Scenario[] = [...SHELL, ...TESTS, ...PRINTING, ...HELP];
