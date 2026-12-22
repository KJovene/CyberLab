//! `bash`, `sh`, `source` et `.` : leurs pages d'aide et les formes non simulées.
//!
//! Le shell exécute lui-même les scripts (`bash f`, `bash -c texte`, `./f`, `source f`). Ces commandes ne répondent que
//! pour le reste : une option, ou un script lancé par un autre programme (`sudo bash f`, `xargs`, `find -exec`).

use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;

static BASH_MANUAL: Manual = Manual {
    synopsis: &[
        "bash fichier [argument...]",
        "bash -c commandes [nom [argument...]]",
    ],
    description: &[
        "bash est le shell : c'est lui qui lit chaque ligne que tu tapes. « bash fichier » lui fait lire les commandes d'un fichier, une ligne après l'autre : c'est un script. Le script tourne dans un nouveau bash : ses variables, ses cd et son exit ne changent rien à ton terminal. Il ne voit que les variables exportées (export).",
        "« ./fichier » lance un script exécutable : il faut d'abord lui donner le droit d'exécution (chmod +x fichier), sinon bash répond « Permission denied ». La première ligne peut indiquer l'interpréteur : #!/bin/bash (ou #!/bin/sh).",
        "Dans le script, $0 est son nom, $1 à $9 les arguments, $# leur nombre, \"$@\" tous les arguments (chacun gardé entier), $* tous les arguments en une chaîne. exit n termine le script avec le code n. Les lignes qui commencent par # sont des commentaires ; une ligne finie par \\ continue sur la suivante ; une boucle for peut s'étaler sur plusieurs lignes.",
        "Une erreur est signalée avec la ligne du script : « ./verif.sh: line 3: … ». Écris tes scripts dans l'onglet Code d'une mission : un fichier .sh enregistré est copié dans ~/scripts sur ta machine.",
    ],
    options: &[(
        "-c commandes",
        "exécute le texte commandes comme un script ($0 vaut le nom donné ensuite).",
    )],
    examples: &[
        (
            "bash scripts/verif.sh",
            "exécute le script, sans droit d'exécution nécessaire.",
        ),
        (
            "chmod +x scripts/verif.sh",
            "rend le script exécutable : « ./scripts/verif.sh 10.10.0.10 » le lance alors avec un argument ($1).",
        ),
        (
            "bash -c 'echo $0 a reçu $1' test bonjour",
            "affiche « test a reçu bonjour ».",
        ),
    ],
    not_simulated: Some(
        "if, while, until, case, les fonctions et read dans les scripts ; bash interactif imbriqué (bash seul) ; les options (-x, -e…) ; un script lancé par sudo, xargs ou find -exec ; $$ dans un script vaut le numéro du shell qui le lance. sh est ici le même shell que bash.",
    ),
    see_also: &["source", "chmod", "for", "test"],
};

static SH_MANUAL: Manual = Manual {
    synopsis: &[
        "sh fichier [argument...]",
        "sh -c commandes [nom [argument...]]",
    ],
    description: &[
        "sh exécute un script comme bash (dans CyberLab, sh est le même shell que bash). Un script qui commence par #!/bin/sh est lancé ainsi par « ./fichier ».",
    ],
    options: &[(
        "-c commandes",
        "exécute le texte commandes comme un script.",
    )],
    examples: &[("sh scripts/verif.sh", "exécute le script.")],
    not_simulated: Some(
        "les différences de dash (le sh de Debian) avec bash, sh interactif, les options.",
    ),
    see_also: &["bash", "source"],
};

const SOURCE_ARGUMENTS: &str = "Avec des arguments, ils deviennent $1, $2… pendant la lecture du fichier. Le droit d'exécution n'est pas nécessaire, seulement le droit de lecture.";
const SOURCE_NOT_SIMULATED: &str = "la recherche du fichier dans PATH, return.";

static SOURCE_MANUAL: Manual = Manual {
    synopsis: &["source fichier [argument...]"],
    description: &[
        "source lit et exécute les commandes du fichier dans le shell courant, comme si tu les tapais : contrairement à « bash fichier », les variables définies et les cd faits par le fichier restent après. Un exit dans le fichier ferme le shell courant (ta session ssh ou su).",
        SOURCE_ARGUMENTS,
    ],
    options: &[],
    examples: &[
        (
            "source scripts/variables.sh",
            "définit dans ton shell les variables du fichier.",
        ),
        (
            "source scripts/variables.sh && echo $CIBLE",
            "affiche une variable définie par le fichier.",
        ),
    ],
    not_simulated: Some(SOURCE_NOT_SIMULATED),
    see_also: &["bash", "export"],
};

static DOT_MANUAL: Manual = Manual {
    synopsis: &[". fichier [argument...]"],
    description: &[
        ". lit et exécute les commandes du fichier dans le shell courant, comme si tu les tapais : contrairement à « bash fichier », les variables définies et les cd faits par le fichier restent après. Un exit dans le fichier ferme le shell courant (ta session ssh ou su).",
        SOURCE_ARGUMENTS,
    ],
    options: &[],
    examples: &[
        (
            ". scripts/variables.sh",
            "définit dans ton shell les variables du fichier.",
        ),
        (
            ". scripts/variables.sh && echo $CIBLE",
            "affiche une variable définie par le fichier.",
        ),
    ],
    not_simulated: Some(SOURCE_NOT_SIMULATED),
    see_also: &["source", "bash", "export"],
};

/// Réponse à `bash` seul au terminal : un shell interactif dans un autre.
pub(crate) fn interactive_shell(name: &str) -> String {
    format!(
        "(CyberLab) un {name} interactif imbriqué n'est pas simulé : pour lancer un script, tape « {name} fichier.sh »."
    )
}

/// Réponse à un script lancé par un autre programme (`sudo bash f`, `xargs bash`).
pub(super) fn indirect_script(example: &str) -> CommandResult {
    let message = format!(
        "(CyberLab) un script lancé par un autre programme (sudo, xargs, find -exec, env) n'est pas simulé : tape « {example} » directement."
    );
    CommandResult::failure(message, 126)
}

/// Réponse à `source` sans fichier.
pub(crate) fn missing_file(name: &str) -> String {
    format!("bash: {name}: filename argument required\n{name}: usage: {name} filename [arguments]")
}

/// `bash` ou `sh`, qui est ici le même shell.
pub(super) struct Bash {
    name: &'static str,
    summary: &'static str,
    manual: &'static Manual,
}

impl Bash {
    pub(super) const BASH: Self = Self {
        name: "bash",
        summary: "Exécute un script (fichier de commandes du shell).",
        manual: &BASH_MANUAL,
    };
    pub(super) const SH: Self = Self {
        name: "sh",
        summary: "Exécute un script, comme bash.",
        manual: &SH_MANUAL,
    };
}

impl Command for Bash {
    fn name(&self) -> &'static str {
        self.name
    }

    fn summary(&self) -> &'static str {
        self.summary
    }

    fn manual(&self) -> &Manual {
        self.manual
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let name = self.name;
        let (is_option, arguments) = match context.arguments() {
            [first, rest @ ..] if first == "--" => (false, rest),
            arguments => (true, arguments),
        };
        Ok(match arguments {
            [] => CommandResult::failure(interactive_shell(name), 2),
            // Le compte des arguments comprend le `--`.
            [first] if is_option && first == "-c" => {
                CommandResult::failure(format!("{name}: -c: option requires an argument"), 2)
            }
            [first, ..] if first == "-c" => indirect_script(&format!("{name} -c …")),
            [first, ..] if is_option && first.starts_with('-') && first != "-" => {
                CommandResult::unsupported_option(name, first)
            }
            _ => indirect_script(&format!("{name} fichier")),
        })
    }
}

/// `source` ou `.`, son autre nom.
pub(super) struct Source {
    name: &'static str,
    summary: &'static str,
    manual: &'static Manual,
}

impl Source {
    pub(super) const SOURCE: Self = Self {
        name: "source",
        summary: "Exécute les commandes d'un fichier dans le shell courant.",
        manual: &SOURCE_MANUAL,
    };
    pub(super) const DOT: Self = Self {
        name: ".",
        summary: "Comme source.",
        manual: &DOT_MANUAL,
    };
}

impl Command for Source {
    fn name(&self) -> &'static str {
        self.name
    }

    fn summary(&self) -> &'static str {
        self.summary
    }

    fn manual(&self) -> &Manual {
        self.manual
    }

    /// Un autre programme ne trouve pas une commande interne : seul `--help` arrive jusqu'ici.
    fn run(&self, _context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        Ok(CommandResult::failure(missing_file(self.name), 2))
    }
}
