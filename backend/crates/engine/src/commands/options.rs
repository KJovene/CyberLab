use std::slice;
use std::str::Chars;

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
            letters: "".chars(),
            letters_read: 0,
            rows_read: 0,
            options_ended: false,
        }
    }

    fn unsupported(&self, option: &str) -> CommandResult {
        CommandResult::unsupported_option(self.command, option)
    }
}

/// Octets d'un groupe d'options (`-aas`) qui sont de ces lettres, jusqu'à la première autre ; aucun pour un autre
/// argument.
pub(super) fn known_letters(argument: &str, is_known: impl Fn(u8) -> bool) -> usize {
    let group = argument.strip_prefix('-').unwrap_or_default();
    split_known(group, is_known).0.len()
}

/// Sépare un groupe d'options à sa première lettre qui n'est pas de celles-ci, toutes ASCII.
pub(super) fn split_known(group: &str, is_known: impl Fn(u8) -> bool) -> (&str, &str) {
    let unknown = group
        .as_bytes()
        .iter()
        .position(|letter| !is_known(*letter));
    group.split_at(unknown.unwrap_or(group.len()))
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
    letters: Chars<'a>,
    letters_read: u64,
    /// Lignes de la table des lettres sans valeur comparées pour les trouver.
    rows_read: usize,
    options_ended: bool,
}

impl<'a, F: Copy, V: Copy> OptionReader<'a, F, V> {
    /// Travail fait jusqu'ici, en caractères : cinq lettres en valent trois, et 17 lignes de la table une lettre.
    pub(super) fn work(&self) -> u64 {
        (17 * self.letters_read + self.rows_read as u64) / 28
    }

    fn read_letter(&mut self, letter: char) -> Result<Argument<'a, F, V>, CommandResult> {
        for (row, (flag, option)) in self.spec.flags.iter().enumerate() {
            if *flag == letter {
                self.rows_read += row + 1;
                return Ok(Argument::Flag(*option));
            }
        }
        let option = find(self.spec.valued, letter);
        let option = option.ok_or_else(|| self.spec.unsupported(&format!("-{letter}")))?;
        let attached = std::mem::replace(&mut self.letters, "".chars()).as_str();
        let value = if attached.is_empty() {
            self.arguments.next().map(String::as_str)
        } else {
            Some(attached)
        };
        let value = value.ok_or_else(|| (self.spec.missing_value)(self.spec.command, letter))?;
        Ok(Argument::Valued(option, value))
    }
}

impl<'a, F: Copy, V: Copy> Iterator for OptionReader<'a, F, V> {
    type Item = Result<Argument<'a, F, V>, CommandResult>;

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            if let Some(letter) = self.letters.next() {
                self.letters_read += 1;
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
                self.letters = argument[1..].chars();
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
    fn un_groupe_se_lit_jusqu_a_sa_premiere_lettre_inconnue() {
        let known = |argument| known_letters(argument, |letter| matches!(letter, b'a' | b's'));
        for (argument, expected) in [
            ("-aas", 3),
            ("-axa", 1),
            ("-é", 0),
            ("-", 0),
            ("", 0),
            ("as", 0),
            ("--a", 0),
        ] {
            assert_eq!(known(argument), expected, "{argument}");
        }
    }

    #[test]
    fn une_option_inconnue_est_citee_telle_qu_ecrite() {
        assert_eq!(read("-né"), ["n".to_owned(), unsupported("-é")]);
        assert_eq!(read("--number=3"), [unsupported("--number=3")]);
        assert_eq!(read("---"), [unsupported("---")]);
    }
}
