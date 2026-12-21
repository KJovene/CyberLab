use std::slice;

/// Options acceptées par une commande, à la manière de GNU : lettres regroupées (`-nE`), valeur collée ou
/// dans l'argument suivant, options longues qui désignent une lettre.
#[derive(Debug)]
pub(super) struct OptionSpec {
    /// Lettres sans valeur.
    pub(super) flags: &'static str,
    /// Lettres suivies d'une valeur.
    pub(super) valued: &'static str,
    pub(super) long: &'static [(&'static str, char)],
    /// `--` finit les options.
    pub(super) has_end_marker: bool,
}

/// Élément d'une ligne de commande.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Argument<'a> {
    Flag(char),
    Valued(char, &'a str),
    Operand(&'a str),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum OptionError {
    /// Option telle qu'il faut la citer (`-z`, `--zero`).
    Unsupported(String),
    MissingValue(char),
}

impl OptionSpec {
    /// Lit les arguments un à un, dans l'ordre.
    pub(super) fn read<'a>(&'a self, arguments: &'a [String]) -> OptionReader<'a> {
        OptionReader {
            spec: self,
            arguments: arguments.iter(),
            letters: "",
            options_ended: false,
        }
    }
}

/// Lecture en cours d'une ligne de commande.
pub(super) struct OptionReader<'a> {
    spec: &'a OptionSpec,
    arguments: slice::Iter<'a, String>,
    /// Lettres du groupe en cours qui restent à lire.
    letters: &'a str,
    options_ended: bool,
}

impl<'a> OptionReader<'a> {
    fn read_letter(&mut self, letter: char) -> Result<Argument<'a>, OptionError> {
        if self.spec.valued.contains(letter) {
            let attached = std::mem::take(&mut self.letters);
            let value = if attached.is_empty() {
                self.arguments.next().map(String::as_str)
            } else {
                Some(attached)
            };
            let value = value.ok_or(OptionError::MissingValue(letter))?;
            return Ok(Argument::Valued(letter, value));
        }
        if self.spec.flags.contains(letter) {
            Ok(Argument::Flag(letter))
        } else {
            Err(OptionError::Unsupported(format!("-{letter}")))
        }
    }
}

impl<'a> Iterator for OptionReader<'a> {
    type Item = Result<Argument<'a>, OptionError>;

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            let mut letters = self.letters.chars();
            if let Some(letter) = letters.next() {
                self.letters = letters.as_str();
                return Some(self.read_letter(letter));
            }
            let argument = self.arguments.next()?;
            if self.options_ended {
                return Some(Ok(Argument::Operand(argument)));
            }
            if argument == "--" && self.spec.has_end_marker {
                self.options_ended = true;
            } else if argument.starts_with("--") {
                let long = self.spec.long.iter().find(|(name, _)| name == argument);
                return Some(match long {
                    Some((_, letter)) => self.read_letter(*letter),
                    None => Err(OptionError::Unsupported(argument.clone())),
                });
            } else if argument.len() > 1 && argument.starts_with('-') {
                self.letters = &argument[1..];
            } else {
                return Some(Ok(Argument::Operand(argument)));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPEC: OptionSpec = OptionSpec {
        flags: "nE",
        valued: "d",
        long: &[("--number", 'n'), ("--data", 'd')],
        has_end_marker: true,
    };

    fn read(line: &str) -> Vec<String> {
        let arguments: Vec<String> = line.split(' ').map(str::to_owned).collect();
        SPEC.read(&arguments)
            .map(|argument| match argument {
                Ok(Argument::Flag(letter)) => format!("{letter}"),
                Ok(Argument::Valued(letter, value)) => format!("{letter}={value}"),
                Ok(Argument::Operand(operand)) => format!("<{operand}>"),
                Err(OptionError::Unsupported(option)) => format!("refus {option}"),
                Err(OptionError::MissingValue(letter)) => format!("manque {letter}"),
            })
            .collect()
    }

    #[test]
    fn lettres_groupees_formes_longues_et_operandes_melanges() {
        assert_eq!(
            read("-nE f --number - -n"),
            ["n", "E", "<f>", "n", "<->", "n"]
        );
        assert_eq!(read("-n -- -E --"), ["n", "<-E>", "<-->"]);
    }

    #[test]
    fn une_valeur_est_collee_ou_dans_l_argument_suivant() {
        assert_eq!(read("-nda=1 -d -n --data x"), ["n", "d=a=1", "d=-n", "d=x"]);
        assert_eq!(read("f -d"), ["<f>", "manque d"]);
        assert_eq!(read("--data"), ["manque d"]);
    }

    #[test]
    fn une_option_inconnue_est_citee_telle_qu_ecrite() {
        assert_eq!(read("-né"), ["n", "refus -é"]);
        assert_eq!(read("--number=3"), ["refus --number=3"]);
        assert_eq!(read("---"), ["refus ---"]);
    }
}
