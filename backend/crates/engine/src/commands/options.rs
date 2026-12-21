use std::slice;

use super::CommandResult;

/// Options acceptées par une commande, à la manière de GNU : lettres regroupées (`-nE`), valeur collée ou
/// dans l'argument suivant, options longues qui désignent une lettre.
///
/// `F` et `V` : ce que la commande associe à une lettre sans valeur, et à une lettre suivie d'une valeur.
pub(super) struct OptionSpec<F: 'static, V: 'static> {
    pub(super) command: &'static str,
    pub(super) flags: &'static [(char, F)],
    pub(super) valued: &'static [(char, V)],
    pub(super) long: &'static [(&'static str, char)],
    /// `--` finit les options.
    pub(super) has_end_marker: bool,
    /// Refus d'une lettre à qui il manque sa valeur (commande, lettre).
    pub(super) missing_value: fn(&str, char) -> CommandResult,
}

/// Élément d'une ligne de commande.
pub(super) enum Argument<'a, F, V> {
    Flag(F),
    Valued(V, &'a str),
    Operand(&'a str),
}

impl<F: Copy, V: Copy> OptionSpec<F, V> {
    /// Lit les arguments un à un, dans l'ordre ; une option refusée donne la réponse de la commande.
    pub(super) fn read<'a>(&'a self, arguments: &'a [String]) -> OptionReader<'a, F, V> {
        OptionReader {
            spec: self,
            arguments: arguments.iter(),
            letters: "",
            options_ended: false,
        }
    }

    fn unsupported(&self, option: &str) -> CommandResult {
        CommandResult::unsupported_option(self.command, option)
    }
}

/// Refus des outils GNU : `option requires an argument -- 'd'`.
pub(super) fn gnu_missing_value(command: &str, letter: char) -> CommandResult {
    let message = format!(
        "{command}: option requires an argument -- '{letter}'\nTry '{command} --help' for more information."
    );
    CommandResult::failure(message, 1)
}

/// Lecture en cours d'une ligne de commande.
pub(super) struct OptionReader<'a, F: 'static, V: 'static> {
    spec: &'a OptionSpec<F, V>,
    arguments: slice::Iter<'a, String>,
    /// Lettres du groupe en cours qui restent à lire.
    letters: &'a str,
    options_ended: bool,
}

impl<'a, F: Copy, V: Copy> OptionReader<'a, F, V> {
    fn read_letter(&mut self, letter: char) -> Result<Argument<'a, F, V>, CommandResult> {
        if let Some(option) = find(self.spec.valued, letter) {
            let attached = std::mem::take(&mut self.letters);
            let value = if attached.is_empty() {
                self.arguments.next().map(String::as_str)
            } else {
                Some(attached)
            };
            let value =
                value.ok_or_else(|| (self.spec.missing_value)(self.spec.command, letter))?;
            return Ok(Argument::Valued(option, value));
        }
        let option = find(self.spec.flags, letter);
        let option = option.ok_or_else(|| self.spec.unsupported(&format!("-{letter}")))?;
        Ok(Argument::Flag(option))
    }
}

impl<'a, F: Copy, V: Copy> Iterator for OptionReader<'a, F, V> {
    type Item = Result<Argument<'a, F, V>, CommandResult>;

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
                return Some(match find(self.spec.long, argument) {
                    Some(letter) => self.read_letter(letter),
                    None => Err(self.spec.unsupported(argument)),
                });
            } else if argument.len() > 1 && argument.starts_with('-') {
                self.letters = &argument[1..];
            } else {
                return Some(Ok(Argument::Operand(argument)));
            }
        }
    }
}

fn find<K: PartialEq, T: Copy>(table: &[(K, T)], key: K) -> Option<T> {
    let mut rows = table.iter();
    rows.find(|(existing, _)| *existing == key).map(|row| row.1)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPEC: OptionSpec<char, char> = OptionSpec {
        command: "outil",
        flags: &[('n', 'n'), ('E', 'E')],
        valued: &[('d', 'd')],
        long: &[("--number", 'n'), ("--data", 'd')],
        has_end_marker: true,
        missing_value: gnu_missing_value,
    };

    fn read(line: &str) -> Vec<String> {
        let arguments: Vec<String> = line.split(' ').map(str::to_owned).collect();
        SPEC.read(&arguments)
            .map(|argument| match argument {
                Ok(Argument::Flag(letter)) => format!("{letter}"),
                Ok(Argument::Valued(letter, value)) => format!("{letter}={value}"),
                Ok(Argument::Operand(operand)) => format!("<{operand}>"),
                Err(refusal) => format!("{} {}", refusal.exit_code(), refusal.stderr()),
            })
            .collect()
    }

    fn unsupported(option: &str) -> String {
        format!(
            "2 outil: option '{option}' non simulée dans CyberLab. Tape « man outil » pour les options disponibles."
        )
    }

    #[test]
    fn lettres_groupees_formes_longues_et_operandes_melanges() {
        let mixed = ["n", "E", "<f>", "n", "<->", "n"];
        assert_eq!(read("-nE f --number - -n"), mixed);
        assert_eq!(read("-n -- -E --"), ["n", "<-E>", "<-->"]);
    }

    #[test]
    fn une_valeur_est_collee_ou_dans_l_argument_suivant() {
        let missing =
            "1 outil: option requires an argument -- 'd'\nTry 'outil --help' for more information.";
        assert_eq!(read("-nda=1 -d -n --data x"), ["n", "d=a=1", "d=-n", "d=x"]);
        assert_eq!(read("f -d"), ["<f>", missing]);
        assert_eq!(read("--data"), [missing]);
    }

    #[test]
    fn une_option_inconnue_est_citee_telle_qu_ecrite() {
        assert_eq!(read("-né"), ["n".to_owned(), unsupported("-é")]);
        assert_eq!(read("--number=3"), [unsupported("--number=3")]);
        assert_eq!(read("---"), [unsupported("---")]);
    }
}
