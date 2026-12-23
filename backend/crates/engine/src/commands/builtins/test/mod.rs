//! `test` et `[` : vérifient une condition sur des fichiers, des textes ou des nombres.

mod expression;
mod operand;

use expression::{Evaluation, TestError};

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};

static TEST_MANUAL: Manual = Manual {
    synopsis: &["test expression"],
    description: &[
        "test vérifie une condition : son code de sortie vaut 0 si elle est vraie, 1 sinon. On l'enchaîne avec && (si vrai) et || (si faux). [ expression ] est la même commande ; son dernier argument doit être ], entouré d'espaces.",
        "Mets les variables entre guillemets (\"$USER\") : une variable vide ou qui contient des espaces fausserait le test.",
    ],
    options: &[
        (
            "-e f",
            "f existe ; -f : fichier ordinaire ; -d : dossier ; -L (ou -h) : lien symbolique ; -p, -S, -b, -c : tube, socket, périphérique.",
        ),
        ("-s f", "f existe et n'est pas vide."),
        (
            "-r f",
            "tu peux lire f ; -w : y écrire ; -x : l'exécuter (ou traverser le dossier).",
        ),
        (
            "-u f",
            "bit setuid ; -g : setgid ; -k : sticky ; -O : f t'appartient ; -G : à ton groupe.",
        ),
        ("-z s", "la chaîne s est vide ; -n s : elle ne l'est pas."),
        ("a = b", "chaînes égales (aussi ==) ; a != b : différentes."),
        (
            "a -eq b",
            "entiers égaux ; -ne différents, -lt <, -le ≤, -gt >, -ge ≥.",
        ),
        (
            "a -nt b",
            "le fichier a est plus récent que b ; -ot : plus ancien ; -ef : le même fichier.",
        ),
        (
            "!",
            "négation ; -a : et ; -o : ou ; \\( … \\) : parenthèses.",
        ),
    ],
    examples: &[
        (
            "test -f /etc/passwd && echo oui",
            "oui : le fichier existe.",
        ),
        (
            "test -w /etc/passwd || echo non",
            "peux-tu modifier ce fichier ?",
        ),
        (
            "test \"$USER\" = root || echo pas root",
            "compare deux chaînes.",
        ),
        ("test 3 -gt 2 && echo plus grand", "compare deux entiers."),
    ],
    not_simulated: Some("[[ … ]], -t (terminal), -N, -v (variable définie)."),
    see_also: &["[", "true", "false"],
};

static BRACKET_MANUAL: Manual = Manual {
    synopsis: &["[ expression ]"],
    description: &[
        "test vérifie une condition : son code de sortie vaut 0 si elle est vraie, 1 sinon. On l'enchaîne avec && (si vrai) et || (si faux). [ expression ] est la même commande ; son dernier argument doit être ], entouré d'espaces.",
        "Mets les variables entre guillemets (\"$USER\") : une variable vide ou qui contient des espaces fausserait le test.",
    ],
    options: &[
        (
            "-e f",
            "f existe ; -f : fichier ordinaire ; -d : dossier ; -L (ou -h) : lien symbolique ; -p, -S, -b, -c : tube, socket, périphérique.",
        ),
        ("-s f", "f existe et n'est pas vide."),
        (
            "-r f",
            "tu peux lire f ; -w : y écrire ; -x : l'exécuter (ou traverser le dossier).",
        ),
        (
            "-u f",
            "bit setuid ; -g : setgid ; -k : sticky ; -O : f t'appartient ; -G : à ton groupe.",
        ),
        ("-z s", "la chaîne s est vide ; -n s : elle ne l'est pas."),
        ("a = b", "chaînes égales (aussi ==) ; a != b : différentes."),
        (
            "a -eq b",
            "entiers égaux ; -ne différents, -lt <, -le ≤, -gt >, -ge ≥.",
        ),
        (
            "a -nt b",
            "le fichier a est plus récent que b ; -ot : plus ancien ; -ef : le même fichier.",
        ),
        (
            "!",
            "négation ; -a : et ; -o : ou ; \\( … \\) : parenthèses.",
        ),
    ],
    examples: &[
        ("[ -f /etc/passwd ] && echo oui", "oui : le fichier existe."),
        (
            "[ -w /etc/passwd ] || echo non",
            "peux-tu modifier ce fichier ?",
        ),
        (
            "[ \"$USER\" = root ] || echo pas root",
            "compare deux chaînes.",
        ),
        ("[ 3 -gt 2 ] && echo plus grand", "compare deux entiers."),
    ],
    not_simulated: Some("[[ … ]], -t (terminal), -N, -v (variable définie)."),
    see_also: &["test", "true", "false"],
};

/// `test`, ou `[` dont le dernier argument doit être `]`.
pub(in crate::commands) struct Test {
    is_bracket: bool,
}

impl Test {
    pub(in crate::commands) const COMMAND: Self = Self { is_bracket: false };
    pub(in crate::commands) const BRACKET: Self = Self { is_bracket: true };
}

impl Command for Test {
    fn name(&self) -> &'static str {
        if self.is_bracket { "[" } else { "test" }
    }

    fn summary(&self) -> &'static str {
        if self.is_bracket {
            "Vérifie une condition : [ expression ] (comme test)."
        } else {
            "Vérifie une condition (fichier, chaîne, entier)."
        }
    }

    fn manual(&self) -> &Manual {
        if self.is_bracket {
            &BRACKET_MANUAL
        } else {
            &TEST_MANUAL
        }
    }

    /// Compté selon l'expression : un seul texte n'est pas lu.
    fn cost_of_reading(&self, _bytes: usize) -> u64 {
        0
    }

    /// Son premier argument est une donnée, jamais une option.
    fn has_help_option(&self) -> bool {
        false
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let mut arguments = context.arguments();
        if self.is_bracket {
            arguments = match arguments.split_last() {
                Some((last, others)) if last == "]" => others,
                _ => return Ok(CommandResult::failure("bash: [: missing `]'", 2)),
            };
        }
        context.charge_uncounted(work_of(arguments))?;
        Ok(
            match Evaluation::new(self.name(), context).evaluate(arguments) {
                Ok(is_true) => CommandResult::failure("", u8::from(!is_true)),
                Err(TestError(message)) => CommandResult::failure(message, 2),
            },
        )
    }
}

/// Travail de reconnaître un mot d'une expression.
const WORD_COST: u64 = 3;

/// Travail d'évaluer une expression, en caractères : un nombre ou un chemin est lu, deux textes sont comparés.
fn work_of(arguments: &[String]) -> u64 {
    let is_operator = |word: &str| word.starts_with('-') && word.len() == 3;
    let compares_numbers = arguments
        .iter()
        .any(|word| is_operator(word) && !matches!(word.as_str(), "-nt" | "-ot" | "-ef"));
    let read = arguments.iter().map(|word| {
        if compares_numbers {
            // Les chiffres sont relus pour calculer le nombre.
            cost::number(word) * 3 / 2
        } else {
            0
        }
    });
    // Un chemin qui n'est cité nulle part est recopié une fois de moins ; un chemin relatif l'est à la suite du dossier.
    let path = |word: &str| {
        let joined = if word.starts_with('/') { 0 } else { word.len() };
        cost::path(word) - cost::measured(word.len()) + cost::copied(joined)
    };
    let pairs = arguments.windows(2).map(|words| match words[0].as_str() {
        "-z" | "-n" | "-a" | "-o" => 0,
        "-nt" | "-ot" | "-ef" => path(&words[1]),
        operator if operator.starts_with('-') && operator.len() == 2 => path(&words[1]),
        _ if matches!(words[1].as_str(), "-nt" | "-ot" | "-ef") => path(&words[0]),
        _ => 0,
    });
    let compared = arguments.windows(3).map(|words| match words[1].as_str() {
        "=" | "==" | "!=" if words[0].len() != words[2].len() => 0,
        "=" | "==" | "!=" | "<" | ">" => words[0].len().min(words[2].len()),
        _ => 0,
    });
    let words = arguments.len() as u64 * WORD_COST;
    words + read.chain(pairs).sum::<u64>() + cost::scanned(compared.sum())
}
