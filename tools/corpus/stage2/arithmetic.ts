/** Arithmétique `$((…))`. */
import { trial, type Scenario } from "../scenario";

const rep = (n: number, text: string) => text.repeat(n);

export const ARITHMETIC_SCENARIOS: Scenario[] = [
  trial("arith-operations", "opérations, priorités, puissance, division entière", [
    "echo $((1+2*3)) $(((1+2)*3)) $((2**10)) $((2**3**2)) $((-7/2)) $((-7%3)) $((7%-3))", "echo $((10-3-2)) $((100/10/5)) $((1,2,3))",
    "echo $(( 5 )) $(()) $((  ))", "echo \"$((1 + 1))\"x$((2))",
  ]),
  trial("arith-comparaisons", "comparaisons, logique, choix", [
    "i=4; echo $((i>3 && i<5)) $((i<=3 || i==4)) $((i!=4)) $(( ! i )) $(( ! 0 )) $((i>=4))", "echo $((!i))", "echo $((1?2:3)) $((0?2:3)) $((0?1:0?2:3))",
    "echo $((0 && 1/0)) $((1 || 1/0))", "echo $((1?2))", "echo $((1?2:))",
  ]),
  trial("arith-bits", "décalages et opérations bit à bit", [
    "echo $((6&3)) $((6|3)) $((6^3)) $((~5)) $((1<<4)) $((256>>4)) $((-8>>1))", "echo $((1<<63)) $((1<<64)) $((1<<-1)) $((5&3|4^1))",
  ]),
  trial("arith-nombres", "octal, hexadécimal, débordement sur 64 bits", [
    "echo $((010)) $((0x1F)) $((0XaB)) $((0))", "echo $((08))", "echo $((0x))",
    "echo $((9223372036854775807+1)) $((9223372036854775808)) $((-9223372036854775808/-1))", "echo $((99999999999999999999))", "echo $((3**40)) $((3**41))",
    "echo $((1.5))", "echo $((2a))",
  ]),
  trial("arith-variables", "variables avec ou sans $, vides, absentes, qui contiennent une expression", [
    "i=4; echo $((i*2)) $(($i*2)) $((${i}+1))", "echo $((nope)) $((nope+1))", "e='1+2'; echo $((e*2)) $(($e*2))", "V='   7   '; echo $((V*2))",
    "a=b; b=c; c=5; echo $((a))", "z=z; echo $((z)); echo jamais", "X=abc; echo $((X))", "S='a b'; echo $((S))",
    "echo $(($(echo 3)*2)) $((\"2\"+1)) $((${#i}+$?))",
  ]),
  trial("arith-erreurs", "division par zéro, syntaxe, caractères refusés : le reste de la ligne est abandonné", [
    "echo $((1/0)); echo jamais", "echo $?", "echo $((5%0))", "echo $((2**-1))", "echo $((1+))", "echo $((*2))", "echo $((1 2))", "echo $(((1))", "echo $((1)",
    "echo $((a.b))", "echo $((1 @ 2))", "echo $(( 1 + ( 2 ))",
  ]),
  trial("arith-affectations", "affectations et bases refusées", [
    "i=1; echo $((i++))", "echo $((i=5))", "echo $((i+=1))", "echo $((--i))", "echo $((2#101))", "echo $((- -i)) $((+ +i))",
  ]),
  trial("arith-compteur", "compteur dans une boucle", ["n=0; for i in 1 2 3 4; do n=$((n+i)); done; echo $n", "n=0; for i in {1..1000}; do n=$((n + i * 2 % 7)); done; echo $n"]),
  trial("limite-arith-longueur", "expression et valeur de variable de 4 096 caractères au plus", [
    "X='1+'; for i in {1..11}; do X=$X$X; done; echo ${#X}", "echo $((${X}1))", "Y=${X%1+}; echo $((${Y}1))", "echo $((X)); echo jamais",
    "W=$(printf '%5000s' 1); echo $((W))",
  ]),
  trial("limite-arith-imbrication", "parenthèses et signes imbriqués : 64 au plus", [
    `echo $((${rep(64, "(")}1${rep(64, ")")}))`, `echo $((${rep(65, "(")}1${rep(65, ")")}))`, `echo $((${rep(64, "- ")}1))`, `echo $((${rep(65, "- ")}1))`,
    `echo $((${rep(65, "1**")}1))`,
  ]),
  trial("limite-arith-variables", "variables qui en citent d'autres : 16 niveaux, 256 évaluations", [
    "A1=1; A2=A1; A3=A2; A4=A3; A5=A4; A6=A5; A7=A6; A8=A7; A9=A8", "A10=A9; A11=A10; A12=A11; A13=A12; A14=A13; A15=A14; A16=A15; A17=A16", "echo $((A16))",
    "echo $((A17)); echo jamais", `U='${rep(50, "- ")}'`, "B1=1; B2=${U}B1; B3=${U}B2; B4=${U}B3; B5=${U}B4; B6=${U}B5", "echo $((B5))",
    "echo $((B6)); echo jamais",
  ]),
  trial("limite-arith-travail", "travail borné pour une expression et pour une ligne", [
    "A=1; B=A; for i in {1..10}; do B=$B+$B; done; C=B; for i in {1..5}; do C=$C+$C; done", "echo $((B))", "echo $((C)); echo jamais",
    "for i in {1..1000}; do : $((B+B+B+B+B+B+B+B)); done; echo jamais",
  ]),
  trial("arith-ou-substitution", "$(( … )) reste arithmétique, même avec des parenthèses de plus", ["echo $(((1 2)))", "echo $(((1+2)))", "echo $(( (1) + (2) ))"]),
];
