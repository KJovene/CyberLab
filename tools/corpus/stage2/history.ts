/** Rappel de l'historique : `!!`, `!n`, `!-n`, `!texte`, `!$`. */
import { reload, trial, type Scenario } from "../scenario";

export const HISTORY_SCENARIOS: Scenario[] = [
  trial("rappel-formes", "la ligne rappelée est affichée, exécutée et gardée dans l'historique", [
    "echo a", "echo b", "!!", "!1", "!-2 x", "!ech", "!99", "!0", "history", "cat !$", "echo mission.txt", "cat !$",
  ]),
  trial("rappel-absent", "événement introuvable, historique vide", ["!!", "!$", "!1", "!-1", "!x", "echo suite", "history"]),
  trial("rappel-protege", "apostrophes, barre inverse, devant une espace, =, ( ou la fin", [
    "echo a", "echo '!!' \\!! ! != a!", 'echo "!!"', "[ ! -f x ]; echo $?", "echo \"a!\" !(", "echo [!a]* ${!HO} $!a", "echo a!=b", "echo a! b",
  ]),
  trial("rappel-refuse", "« ! » dans un mot de passe : refusé avec un conseil", [
    "echo Pixel!2024", 'echo "Pixel!2024"', "echo 'Pixel!2024'", "echo a!&b", "echo a!;b", 'echo "a!|b"', "echo a!'b'", 'echo a!"b"', "echo a!`b`",
    'echo "Attention!: ok"', "echo a!:b", "echo a!>f", "history",
  ]),
  trial("rappel-non-simule", "modificateurs et autres formes", ["echo a", "!!:1", "!#", "!?ech?", "!^", "!*", "!{x}", "!%", "^a^b", "!ech:p", "!! : x"]),
  trial("rappel-dans-une-ligne", "rappel au milieu, plusieurs fois, avec sudo", [
    "id", "sudo !!", "echo un", "!!; !!", "echo !! | cat", "echo $(!1)", "echo '$X' > f", "!e >> f; cat f", "whoami && !-2",
  ]),
  trial("rappel-dernier-mot", "!$ : dernier mot de la ligne précédente, avec ses guillemets", [
    "echo a 'b c'", "echo !$", "echo a > f", "cat !$", "echo a;", "echo x!$", "echo a &&", "echo !$", "echo \"x", "echo !$",
  ]),
  trial("limite-rappel", "ligne développée : 500 caractères au plus", [`echo ${"x".repeat(300)}`, "!! !!", "!!", "echo ok", "history 1"]),
  trial("rappel-apres-rechargement", "le journal contient la ligne développée : le rejeu ne redéveloppe rien", [
    "echo a", "!!", "echo '!!' \\!1", "!99", reload, "history", "!!", "!1", reload, "!-1",
  ]),
];
