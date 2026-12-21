use thiserror::Error;

use super::limit::LimitExceeded;
use super::syntax::last_token;
use crate::text::{is_white_space, trim, utf16_length};

#[cfg(test)]
mod tests;

/// Unités UTF-16 d'une ligne développée : celle qui est enregistrée reste sous la limite d'une ligne tapée.
const MAX_LINE_LENGTH: usize = 500;
const LENGTH_LIMIT: LimitExceeded = LimitExceeded::new(
    "nombre de caractères d'une ligne développée par l'historique",
    MAX_LINE_LENGTH as u64,
);
const HINT: &str = "\n(CyberLab) hors apostrophes, « ! » rappelle une commande de l'historique : écris ce texte entre apostrophes ('…').";

/// Lignes déjà exécutées dans la session, de la plus ancienne à la plus récente.
#[derive(Debug, Clone, Default)]
pub(crate) struct History {
    entries: Vec<String>,
}

/// Ligne dont les « ! » sont remplacés.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ExpandedLine {
    pub(crate) line: String,
    /// Une commande a été rappelée : le shell affiche alors la ligne avant de l'exécuter.
    pub(crate) changed: bool,
}

/// Rappel refusé : la ligne n'est ni exécutée ni enregistrée. `hint` : conseil ajouté quand le « ! » faisait
/// sans doute partie du texte (un mot de passe…), sinon vide.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub(crate) enum HistoryError {
    #[error("bash: {recall}: event not found{hint}")]
    NotFound { recall: String, hint: &'static str },
    #[error(
        "bash: (CyberLab) la forme « {recall} » de l'historique n'est pas simulée : seuls !!, !n, !-n, !texte et !$ le sont{hint}"
    )]
    UnsupportedForm { recall: String, hint: &'static str },
    #[error(
        "bash: (CyberLab) les désignateurs « {recall}:… » de l'historique ne sont pas simulés{hint}"
    )]
    UnsupportedDesignator { recall: String, hint: &'static str },
    #[error("bash: (CyberLab) la substitution rapide « ^ancien^nouveau » n'est pas simulée")]
    QuickSubstitution,
    #[error(transparent)]
    TooLong(LimitExceeded),
}

impl History {
    pub(crate) fn entries(&self) -> &[String] {
        &self.entries
    }

    /// Ajoute une ligne exécutée, telle qu'elle l'a été : déjà développée.
    pub(crate) fn record(&mut self, line: String) {
        self.entries.push(line);
    }

    /// Remplace, dans une ligne tapée à l'invite, `!!` (la précédente), `!n` (numéro de `history`), `!-n`,
    /// `!texte` (la plus récente qui commence ainsi) et `!$` (dernier mot de la précédente).
    ///
    /// Une ligne rejouée a déjà été développée : elle ne doit pas repasser ici.
    pub(crate) fn expand(&self, line: &str) -> Result<ExpandedLine, HistoryError> {
        if line.starts_with('^') {
            return Err(HistoryError::QuickSubstitution);
        }
        let mut expanded = String::new();
        let mut changed = false;
        let mut quotes = Quotes::default();
        let mut position = 0;
        while let Some(character) = line[position..].chars().next() {
            let after = position + character.len_utf8();
            if character == '\\' && !quotes.is_single {
                // Le caractère suivant est protégé.
                let protected = line[after..].chars().next().map_or(0, char::len_utf8);
                expanded.push_str(&line[position..after + protected]);
                position = after + protected;
                continue;
            }
            quotes.pass(character);
            if character == '!' && quotes.allow_recall(line, position) {
                let recall = Recall::read(&line[position..], quotes.is_double)?;
                expanded.push_str(&self.find(&recall)?);
                changed = true;
                position += recall.written.len();
            } else {
                expanded.push(character);
                position = after;
            }
        }
        if changed && utf16_length(&expanded) > MAX_LINE_LENGTH {
            return Err(HistoryError::TooLong(LENGTH_LIMIT));
        }
        Ok(ExpandedLine {
            line: expanded,
            changed,
        })
    }

    fn find(&self, recall: &Recall<'_>) -> Result<String, HistoryError> {
        let found = match recall.target {
            Target::Previous => self.entries.last().cloned(),
            Target::LastWord => self.entries.last().map(|line| last_word(line)),
            Target::Number(number) => self.numbered(number).cloned(),
            Target::Prefix("") => None,
            Target::Prefix(start) => {
                let mut recent = self.entries.iter().rev();
                recent.find(|line| line.starts_with(start)).cloned()
            }
        };
        found.ok_or_else(|| HistoryError::NotFound {
            recall: recall.written.to_owned(),
            hint: recall.hint,
        })
    }

    /// Ligne numérotée à partir de 1, ou de -1 pour la plus récente.
    fn numbered(&self, number: Option<i64>) -> Option<&String> {
        let number = number?;
        let distance = usize::try_from(number.unsigned_abs()).ok()?;
        let index = if number < 0 {
            self.entries.len().checked_sub(distance)
        } else {
            distance.checked_sub(1)
        };
        self.entries.get(index?)
    }
}

/// Guillemets ouverts à une position de la ligne.
#[derive(Debug, Clone, Copy, Default)]
struct Quotes {
    is_single: bool,
    is_double: bool,
}

impl Quotes {
    fn pass(&mut self, character: char) {
        match character {
            '\'' if !self.is_double => self.is_single = !self.is_single,
            '"' if !self.is_single => self.is_double = !self.is_double,
            _ => {}
        }
    }

    /// Le « ! » placé à `position` rappelle une commande. Comme dans bash, ce n'est qu'un caractère entre
    /// apostrophes, à la fin, devant un blanc, `=`, `(` ou le guillemet qui ferme des guillemets doubles.
    fn allow_recall(self, line: &str, position: usize) -> bool {
        let (before, from) = line.split_at(position);
        let mut after = from.chars().skip(1);
        let is_followed = after.next().is_some_and(|next| {
            !is_white_space(next) && !matches!(next, '=' | '(') && !(self.is_double && next == '"')
        });
        // `$!`, `[!a]` et `${!nom}` : une variable, un motif, une indirection.
        let is_syntax = before.ends_with('$')
            || (before.ends_with('[') && from.contains(']'))
            || (before.ends_with("${") && from.contains('}'));
        !self.is_single && is_followed && !is_syntax
    }
}

/// Rappel écrit dans une ligne.
struct Recall<'l> {
    /// Tel qu'écrit, « ! » compris.
    written: &'l str,
    target: Target<'l>,
    hint: &'static str,
}

enum Target<'l> {
    /// `!!`
    Previous,
    /// `!$`
    LastWord,
    /// `!n`, `!-n` ; `None` pour un nombre démesuré.
    Number(Option<i64>),
    /// `!texte` ; vide devant `;`, `&`…
    Prefix(&'l str),
}

impl<'l> Recall<'l> {
    /// Lit le rappel dont le « ! » commence `text`.
    fn read(text: &'l str, is_quoted: bool) -> Result<Self, HistoryError> {
        let wanted = &text[1..];
        let first = wanted.chars().next().unwrap_or_default();
        let mut hint = if is_quoted { HINT } else { "" };
        let (target, length) = match first {
            '!' => (Target::Previous, 1),
            '$' => (Target::LastWord, 1),
            _ if let Some(number) = leading_number(wanted) => {
                (Target::Number(number.parse().ok()), number.len())
            }
            '#' | '?' | '^' | '*' | ':' | '%' | '{' | '}' => {
                return Err(HistoryError::UnsupportedForm {
                    recall: format!("!{first}"),
                    hint,
                });
            }
            _ => {
                let start = searched_text(wanted);
                if start.is_empty() {
                    hint = HINT;
                }
                (Target::Prefix(start), start.len())
            }
        };
        let (written, rest) = text.split_at(1 + length);
        let mut following = rest.chars();
        if following.next() == Some(':') && following.next().is_some_and(|c| !is_white_space(c)) {
            return Err(HistoryError::UnsupportedDesignator {
                recall: written.to_owned(),
                hint,
            });
        }
        Ok(Self {
            written,
            target,
            hint,
        })
    }
}

/// Nombre qui commence `text`, avec son signe moins éventuel.
fn leading_number(text: &str) -> Option<&str> {
    let digits = text.strip_prefix('-').unwrap_or(text);
    let after = digits.trim_start_matches(|c: char| c.is_ascii_digit());
    (after.len() < digits.len()).then(|| &text[..text.len() - after.len()])
}

/// Texte cherché par `!texte` : il s'arrête avant un guillemet, sauf s'il commence par lui (`!'b'`).
fn searched_text(text: &str) -> &str {
    let is_end = |c: char| is_white_space(c) || ";&|()<>:".contains(c);
    let is_quote = |c: char| matches!(c, '"' | '\'' | '`');
    let ends_with_quote = !text.starts_with(is_quote);
    let end = text.find(|c| is_end(c) || (ends_with_quote && is_quote(c)));
    &text[..end.unwrap_or(text.len())]
}

/// Dernier mot d'une ligne, guillemets compris, ou ce qui suit son dernier blanc si elle est illisible.
fn last_word(line: &str) -> String {
    last_token(line).unwrap_or_else(|| {
        let mut parts = trim(line).rsplit(is_white_space);
        parts.next().unwrap_or_default().to_owned()
    })
}

/// Vrai si la ligne rappelle une commande de l'historique (`!!`, `!12`, `!cat`, `^a^b`).
pub(super) fn recalls_history(line: &str) -> bool {
    History::default().expand(line).is_err()
}
