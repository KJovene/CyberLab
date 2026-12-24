/** Développement des mots : variables, substitutions, accolades, tilde, découpage. */
import { saveFile, trial, type Scenario } from "../scenario";

const VARIABLES: Scenario[] = [
  trial("var-affectation", "affectation, $X, ${X}, guillemets doubles et simples", [
    "X=1; echo $X ${X}b \"$X\" '$X' \\$X", "echo $X$X", "Y=$X; X=2; echo $Y$X", "_a1=ok; echo $_a1", "1a=b", "X =1", "X= ; echo [$X]",
  ]),
  trial("var-ajout", "X+=valeur, sur une variable absente aussi", ["X=abc; X+=def; echo $X", "Z+=neuf; echo $Z", "X+=1 env", "echo $X"]),
  trial("var-inconnue", "variable absente : mot supprimé hors guillemets, vide entre guillemets", [
    "echo a $NOPE b", 'printf "[%s]" "$NOPE" $NOPE; echo', 'printf "[%s]" "" $NOPE""; echo', "echo $NOPE", "$NOPE", '"$NOPE"', "$NOPE echo suite",
  ]),
  trial("var-code-de-sortie", "$? : code de la commande précédente, d'une substitution, d'une ligne à l'autre", [
    "false", "echo $?", "echo $?", "cat absent; echo $?", "X=$(false); echo $?", "X=$(true); echo $?", "X=$(exit 4); echo $?", "X=1; echo $?", "foo; echo $?", 'echo "', "echo $?",
  ]),
  trial("var-valeur-par-defaut", "${X:-mot}, ${X-mot}, ${X:+mot}, ${X+mot} : absente, vide, définie", [
    "echo ${A:-defaut} ${A-x} [${A:+plein}] [${A+plein}]", 'A=""; echo "[${A:-vide}] [${A-vide}] [${A:+plein}] [${A+plein}]"',
    "A=v; echo ${A:-defaut} ${A-x} ${A:+plein} ${A+plein}", 'echo ${B:-"a  b"} ${B:-a  b}', 'echo "${B:-a  b}" ${B:-$A} ${B:-${C:-fin}}',
    "echo ${B:-$(echo calculé)} ${B:-*.txt} ${B:-~}", "echo ${B:-}x",
  ]),
  trial("var-affecter-par-defaut", "${X:=mot} garde la valeur ; impossible sur un paramètre", [
    "echo ${B:=val}; echo $B", "echo ${B:=autre}", 'C=""; echo [${C=x}] ${C:=y} $C', "echo ${1:=x}; echo jamais", "echo ${D:=a b}; echo $D",
  ]),
  trial("var-obligatoire", "${X:?message} : la ligne s'arrête", [
    "echo ${Z:?absent}; echo jamais", "echo $?", "echo ${Z?}", "echo ${Z:?}", 'Z=""; echo [${Z?ok}]; echo ${Z:?vide}', "echo ${Z:?$HOME}",
  ]),
  trial("var-longueur", "${#X} : caractères, accents compris", [
    "echo ${#HOME} ${#NOPE}", "X=été; echo ${#X}", 'X="a b"; echo ${#X}', "echo ${##} ${#?} ${#@}", "X=noël🎄; echo ${#X}",
  ]),
  trial("var-prefixe-suffixe", "${X#…}, ${X##…}, ${X%…}, ${X%%…} avec des motifs simples", [
    "F=rapport.final.txt; echo ${F%.txt} ${F%%.*} ${F#*.} ${F##*.}", "echo ${F%.zip} ${F#x} [${F%%*}] [${F##*}] ${F%} ${F#}", "P=/home/recrue/notes; echo ${P##*/} ${P%/*} ${P#/}",
    'V="a*b"; echo ${V%"*"b} ${V%\\*b} ${V%*b}', "M=.txt; echo ${F%$M} ${F%\"$M\"}", "echo ${F#rapport} ${F%%t*} ${F#*t}",
  ]),
  trial("var-motif-quelconque", "retirer un préfixe ou un suffixe avec ?, […] et plusieurs *", [
    "F=abcabc.log; echo ${F#?} ${F%?} ${F%???}", "echo ${F#[a-b]} ${F##[!c]*c} ${F#*b*} ${F##*b*b}", "echo ${F%c*} ${F%%c*} ${F%[a-z]*[a-z]} ${F#z?}",
    "D=2026-12-08; echo ${D%-??} ${D%%-*} ${D#[0-9][0-9]} ${D##*[!0-9]}", "echo ${D#[[:digit:]]} ${D%[[:digit:]][[:digit:]]}",
  ]),
  trial("var-formes-refusees", "formes ${…} non simulées ou incorrectes", [
    "echo ${HOME/a/b}; echo jamais", "echo ${HOME:1:2}", "echo ${HOME^^} suite", "echo ${HOME,,}", "echo ${HOME@Q}", "echo ${!HOME}", "echo ${a b}", "echo ${}",
    "echo ${-x}", "echo ${1a}",
  ]),
  trial("var-speciales", "$$, $0, $#, $@, $!, $- et $RANDOM à l'invite", [
    "echo $$ $0 $# [$@] [$*] [$!] $-", "echo $(echo $$) | cat", "echo $1 $9 ${10}", "echo $RANDOM; echo jamais", "echo $SRANDOM", "echo ${#}",
    "echo ${RANDOM:0:2}", "echo ${RANDOM.}",
  ]),
  trial("var-environnement", "variables présentes dès le début", ["echo $HOME $USER $LOGNAME $PWD $SHELL", "echo $HOSTNAME $TERM $LANG", "echo $PATH", "echo [$OLDPWD] [$IFS]"]),
  trial("var-devant-une-commande", "A=1 commande : le temps de la commande seulement", [
    "A=1 env", "echo [$A]", "A=x; A=2 env; echo $A", "A=1 echo [$A]", "X=old; X=2 Y=$X env; echo $X [$Y]", "X=1 Y=$X; echo $Y", "HOME=/tmp cd; pwd",
    "A=1 foo; echo $A", "U=1 export U; echo [$U]",
  ]),
];

const WORDS: Scenario[] = [
  trial("mots-decoupage", "découpage hors guillemets : espaces, IFS, mots vides", [
    'L="a  b   c"', "printf '<%s>' $L; echo", "printf '<%s>' \"$L\"; echo", "IFS=,; L=x,y,,z; printf '<%s>' $L; echo", "printf '<%s>' ,$L,; echo",
    'IFS=" ,"; L="a , b,c  d"; printf \'<%s>\' $L; echo', "IFS=; L='a b'; printf '<%s>' $L; echo", "unset IFS; printf '<%s>' $L; echo",
    "T=$'a\\tb\\nd'; printf '<%s>' $T; echo", "V=' a '; printf '<%s>' x$V'y'; echo",
  ]),
  trial("mots-colles", "morceaux protégés, développés et nus dans un même mot", [
    "A='1 2'; printf '<%s>' x\"$A\"y$A'z v'; echo", 'printf "<%s>" "a"\'b\'c\\ d; echo', "printf '<%s>' '' \"\" x''; echo", "echo a\"\"b '' c",
    'B=\'"q"\'; echo $B "$B"',
  ]),
  trial("mots-guillemets-ansi", "$'…' et $\"…\"", [
    "echo $'a\\tb\\n'c", "echo $'it\\'s' $'\\x41\\102\\u00e9\\U0001F511' $'\\e[0m'", 'X=1; echo $"v=$X"', "echo $'\\cA\\?\\\"\\q' \"$'a'\"", "echo $'ouvert",
    "echo $'\\400' $'a\\", "echo a$'b'c",
  ]),
  trial("subst-simple", "$(…) et `…` : découpage, fins de ligne retirées", [
    "echo $(echo a   b)", "echo `whoami`", "echo \"[$(printf 'a\\n\\n\\n')]\"", "echo \"$(printf 'a\\n\\nb')\"", 'echo "$(echo "$(echo "x y")")"',
    "echo $()x $( ) `` y", "echo $(cat notes/todo.txt)", "$(echo echo) bonjour",
  ]),
  trial("subst-accent-grave", "échappements dans `…`", ["echo `echo \\`echo imbriqué\\``", "echo `echo \\$HOME`", 'echo "`echo \\"a  b\\"`"', "echo `echo 'a\\\\b'`", "echo `echo"]),
  trial("subst-sous-shell", "ni cd, ni variable, ni exit, ni umask ne sortent d'une substitution", [
    "echo $(cd /tmp; pwd); pwd", "echo [$(Y=2; echo $Y)] [$Y]", "echo a$(exit 3; echo jamais)b; echo $?", "echo $(umask 077; umask) $(umask)",
    "X=1; echo $(X=2; echo $X)$X", "echo $(export E=1; env > /dev/null)[$E]", "echo $(echo ${N:=neuf})$N",
  ]),
  trial("subst-erreurs", "les erreurs d'une substitution vont à l'écran, dans l'ordre", [
    "echo a; echo [$(cat absent)]", "echo $(foo) suite", "echo $(cat absent 2>&1)", "echo $(echo a; echo b >&2; echo c)", "cat $(echo absent)",
    "echo a$(echo ${Z:?x}; echo jamais)b", "echo $(echo a; |)",
  ]),
  trial("subst-syntaxe", "parenthèses et guillemets dans une substitution, substitution inachevée", [
    "echo $(echo ')' \"(\")", "echo $(echo \"$(echo ')')\")", "echo $(echo a", "echo $(echo 'a)", 'echo "$(echo "a b")"', "echo ${A:-$(echo ')')}",
    "echo ${A:-'}'} \"${A:-'x'}\"", "echo ${A",
  ]),
  trial("subst-dans-une-affectation", "affectation : ni découpage ni motif", [
    "X=$(echo a   b); echo $X", "X=*.txt; echo \"$X\" $X", 'X="$(printf \'a\\n b\')"; echo "$X"', "X={a,b}; echo $X", "X=a\\ b; echo $X",
    "X=$(echo a) Y=$(echo b); echo $X$Y",
  ]),
  trial("subst-guillemets-imbriques", "guillemets, accolades et accents graves à l'intérieur d'une substitution", [
    "X=1; echo $(echo \"${X}\")", "echo $(echo \"${Z:-)}\")", "echo $(echo `echo ')'`)", "echo $(echo \"`echo ')'` b\")", "echo $(echo \"a \\\") b\")",
    "echo $(echo ${Z:-)})", "echo $(echo \\))", "echo \"$(echo \"$(echo ')\"')\")\"", "echo $(echo '`' \"'\")", "echo $(echo \"$(echo \"${Z:-)}\")\")",
    "echo $(echo \"a `echo \"b)\"` c\")", "echo $(echo \"${Z:-\")\"}\") $(echo \"${Z:-'}\")", "echo $(echo `echo a # l'autre )`) b",
  ]),
  trial("var-mot-protege", "guillemets, accents graves et échappements dans ${X:-mot}, nu ou entre guillemets doubles", [
    "echo ${Z:-`echo a`} \"${Z:-`echo b  c`}\"", "echo ${Z:-`echo }`} \"${Z:-`echo }`}\"", "echo ${Z:-$'x\\ty}'} \"${Z:-$'x'}\"",
    "echo \"${Z:-\\$HOME}\" ${Z:-\\$HOME} \"${Z:-\\\\}\"", "echo \"${Z:-\\\"q\\\"}\" \"${Z:-a\"b  c\"d}\" ${Z:-\"b  c\"}",
    "echo ${Z:-\\}} \"${Z:-\\}}\" ${Z:-\"}\"}", "echo \"${Z:-'}\" \"${Z:-${Y:-)}}\"", "echo \"${Z:-$(echo '}')}\" ${Z:-$(echo \"}\")}",
    "echo \"${Z:-5$ $%}\" ${Z:-a$}", "echo \"${Z:-a\\b}\" ${Z:-a\\b} ${Z:-'a\\b'}",
  ]),
  trial("mots-dollar-seul", "un $ qui ne développe rien, un chiffre protégé devant une redirection", [
    "echo 5$ a$ $% \"b$\" \"$\" $", "echo $; echo $.x $=y $/", "echo \"a\"2> f; cat f", "echo a2> f; cat f", "echo \\2> f; cat f; echo '2'> f; cat f",
    "echo \"\"2> f; cat f", "echo 2\"\"> f; cat f",
  ]),
  trial("mots-parametres-positionnels", "${@}, ${*}, \"${@}\" et \"$*\" selon IFS", [
    saveFile("p.sh", [
      "printf '[%s]' ${@}; echo", "printf '[%s]' ${*}; echo", "printf '[%s]' \"${@}\"; echo", "printf '[%s]' \"${*}\"; echo", "IFS=",
      "printf '[%s]' \"$*\"; echo", "printf '[%s]' $*; echo", "IFS=-+", "printf '[%s]' \"$*\"; echo", "unset IFS", "X=\"$*\"; Y=$@; echo \"$X|$Y\"",
    ]),
    "bash scripts/p.sh a 'b  c' d", "bash scripts/p.sh", "bash scripts/p.sh a '' b",
  ]),
  trial("mots-lignes-vides", "lignes vides et tabulations à la suite : un seul séparateur", [
    "T=$'\\n\\na\\n\\n\\nb\\t\\tc \\t\\n'; printf '<%s>' $T; echo", "echo $(printf 'a\\n\\n\\nb\\t\\tc')", "IFS=$'\\n'; printf '<%s>' $T; echo",
    "IFS=$'\\t'; printf '<%s>' $T; echo", "IFS=$' :'; U='a : b::c :'; printf '<%s>' $U; echo", "for i in $U; do echo \"($i)\"; done",
  ]),
  trial("var-prefixe-etoile", "motif texte* et *texte : le plus court et le plus long", [
    "X=abcxabcy; echo [${X#abc*}] [${X##abc*}] [${X#x*}] [${X##x*}]", "echo [${X%*bcy}] [${X%%*bcy}] [${X%*q}] [${X%%*q}]",
    "echo [${X%b*}] [${X%%b*}] [${X#*b}] [${X##*b}] [${X#*q}]",
  ]),
];

const BRACES: Scenario[] = [
  trial("accolades-listes", "listes, imbrication, vides, cas littéraux", [
    "echo {a,b}{1,2}", "echo x{a,{b,c}}y {} {a} '{a,b}' {a,b", "echo a{,b} {,} {a,b}} {{a,b}", "echo {a\\,b,c} {\"a,b\",c} \"{a,b}\"",
    "X=1; echo {$X,2} ${X}{a,b} {a,$(echo b)}", "echo CYBERLAB{un} {a,b", "echo {a,b}*.txt",
  ]),
  trial("accolades-suites", "{1..5}, pas, ordre inverse, lettres, zéros devant", [
    "echo {1..5} {5..1..2} {a..e} {e..a..2}", "echo {01..03} {1..010..3} {-2..2} {-03..1}", "echo {1..3..0} {1..1} {a..3} {1.5..2} {a..c..x}",
    "echo {1..3}{a..b} {Z..b}", "X=3; echo {1..$X}", "echo {1..}", "echo {99999999999999999999..1}",
  ]),
  trial("tilde", "~, ~/, ~utilisateur, ~+, ~- ; protégé ou au milieu d'un mot", [
    'echo ~ ~/notes "~" x~ ~root ~recrue ~admin', "echo '~'/a \\~ ~\"/a\" ~/\"a b\"", "D=~/notes; echo $D", "P=~/a:~/b:x~; echo $P", "X=a; Z=$X~/b; echo $Z; Z=$X:~/b; echo $Z", "cd /tmp; echo ~+ ~-",
    "HOME=/srv; echo ~ ~/x", "unset HOME; echo ~", "echo a=~ ~x/y", "echo {~,~/a}",
  ]),
  trial("ordre-des-developpements", "accolades avant variables, variables avant motifs", [
    "A='{a,b}'; echo $A", "A='*.txt'; echo $A \"$A\"", "A='$HOME'; echo $A", "A='~'; echo $A", "A='a;b'; echo $A", "A='|'; echo a $A cat", "A='echo x'; $A y",
    "A='# non'; echo $A # oui",
  ]),
];

const PATTERNS: Scenario[] = [
  trial("motif-etoile", "* et ? : fichiers cachés exclus, motif gardé sans correspondance", [
    "cat logs/*.log", "echo *", "cd logs; echo *", "echo *.log ?.txt ?.*", "echo *.inexistant x*y", "echo .*", "echo \".\"c* '.c'*", "echo .c* .c?che.log",
  ]),
  trial("motif-crochets", "ensembles, intervalles, négation, classes", [
    "cd logs; echo [ab].* [!a].log [^a].log", "echo [a-c]* [A-Z]*", "echo [[:lower:]].* [[:upper:]]* *[[:digit:]]*", "echo [ab *[ []*",
    "echo x[[]1].log x\\[1]*", "echo [é-ü]* [!a-z]*", "echo []a]* [a-]* [[:inconnue:]a]*", "echo [[:space:]]* *[[:blank:]]* *[[:punct:]]txt",
  ]),
  trial("motif-chemins", "plusieurs niveaux, chemins absolus, barre finale", [
    "echo logs/*.log", "echo */", "echo /home/*/logs", "echo t/*/x", "echo ../recrue/n*", "echo /*/recrue/*/todo*", "echo ./*.txt", "echo //srv//part*",
    "echo */*/x l*n */.c*", "echo raccourci/* vers-*/x",
  ]),
  trial("motif-protege", "guillemets et échappements retirent leur sens aux jokers", [
    "echo logs/'*'.log \"logs/*\" logs/\\*.log", "echo logs/\"deux mots\"*", "echo logs/deux*", "printf '<%s>' logs/deux* logs/*g; echo",
    "echo 'x[1]'* logs/'x[1]'.*", "P='l*s'; echo $P \"$P\"", "echo logs/*\".log\"",
  ]),
  trial("motif-droits", "un dossier qu'on ne peut pas lire ne donne rien", [
    "echo /srv/prive/* /srv/*", "echo /root/* /root/f*", "echo /srv/prive*/f", "echo /srv/depot/* /srv/ferme/*", "echo /home/admin/*",
  ]),
  trial("motif-tri", "ordre dossier par dossier : majuscules, minuscules, accents", ["echo t/*/x t/*", "cd logs; echo *.* ", "> É; > e; > E; > z; > à; echo ?", "echo [e-z] [E-Z]"]),
  trial("motif-commande", "un motif peut donner la commande ou une redirection", [
    "ech*", "bin/sans-e*", "echo a > vid*.txt; cat vide.txt", "echo a > *.txt", "cat < logs/a*", "cat < logs/*.log", "for f in logs/?.log; do echo $f; done",
  ]),
  trial("motif-accents", "accents dans un motif de nom et de valeur", [
    "echo logs/ét* logs/*é* logs/?t?.log", "X=étéé; echo ${X#é} ${X##*é} ${X%é} ${X%%é*} ${X#?} ${X#[é]}", "echo logs/[é-ü]t* logs/z[è]b*",
    "X=noël; echo ${X#no?} ${X%[ë]l} ${#X}",
  ]),
  trial("motif-classes", "chaque classe [:nom:], dans un nom de fichier et dans une valeur", [
    "X='aZ5 _.é'",
    ...["alpha", "digit", "alnum", "upper", "lower", "space", "blank", "punct", "xdigit", "print", "graph", "cntrl"].map(
      (c) => `echo [\${X##*[[:${c}:]]}] [\${X%%[[:${c}:]]*}]; cd ~/logs; echo *[[:${c}:]]*`,
    ),
    "T=$'a\\tb\\x01c\\x7fd'; echo [${T##*[[:cntrl:]]}] [${T##*[[:blank:]]}] [${T%%[![:print:]]*}] [${T##*[![:graph:]]}]",
    "V='fgA'; echo ${V##[[:xdigit:]]} ${V##*[![:xdigit:]]}", "W=$'a\nb'; echo [${W##*[[:space:]]}] \"[${W##*[[:blank:]]}]\"",
    "W='a b'; echo [${W##*[![:graph:]]}] [${W##*[![:print:]]}]",
  ]),
];

export const EXPANSION_SCENARIOS: Scenario[] = [...VARIABLES, ...WORDS, ...BRACES, ...PATTERNS];
