//! Ce que `bash`, `sh`, `source` et `.` demandent d'exécuter, d'après leurs arguments.

/// Script qu'une commande demande d'exécuter.
#[derive(Debug, Clone, Copy)]
pub(super) enum ScriptCall<'c> {
    /// `bash < f`, `cat f | bash`, `bash -` : lu sur l'entrée standard.
    Input {
        program: &'c str,
        arguments: &'c [String],
    },
    /// `bash -c texte nom argument…`
    Text {
        program: &'c str,
        text: &'c str,
        zero: &'c str,
        arguments: &'c [String],
    },
    /// `bash f`, ou `./f` sans programme.
    File {
        program: Option<&'c str>,
        file: &'c str,
        arguments: &'c [String],
    },
    /// `source f`, `. f` : exécuté dans le shell courant.
    Source {
        command: &'c str,
        arguments: &'c [String],
    },
}

impl<'c> ScriptCall<'c> {
    /// Script que lance la commande `name` ; `None` si elle répond elle-même : une autre commande, une aide, une option.
    pub(super) fn read(name: &'c str, arguments: &'c [String]) -> Option<Self> {
        match (name, arguments) {
            ("source" | ".", [first, ..]) if first == "--help" => None,
            ("source" | ".", _) => Some(Self::Source {
                command: name,
                arguments,
            }),
            ("bash" | "sh", [first, rest @ ..]) if first == "--" => Some(match rest {
                [] => Self::Input {
                    program: name,
                    arguments: rest,
                },
                [file, arguments @ ..] => Self::File {
                    program: Some(name),
                    file,
                    arguments,
                },
            }),
            ("bash" | "sh", []) => Some(Self::Input {
                program: name,
                arguments,
            }),
            ("bash" | "sh", [first, rest @ ..]) => match (first.as_str(), rest) {
                ("-", _) => Some(Self::Input {
                    program: name,
                    arguments: rest,
                }),
                ("-c", [text]) => Some(Self::Text {
                    program: name,
                    text,
                    zero: name,
                    arguments: &[],
                }),
                ("-c", [text, zero, arguments @ ..]) => Some(Self::Text {
                    program: name,
                    text,
                    zero,
                    arguments,
                }),
                (option, _) if option.starts_with('-') => None,
                (file, arguments) => Some(Self::File {
                    program: Some(name),
                    file,
                    arguments,
                }),
            },
            _ => None,
        }
    }
}
