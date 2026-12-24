//! Paramètres du shell : ce que désigne un nom, et les formes de `${…}`.

use super::removal::Removal;
use super::scope::ExpansionScope;
use crate::shell::SharedText;
use crate::shell::stop::Stop;
use crate::shell::syntax::{is_name_character, is_name_start};
use crate::text::is_number;

/// Paramètres désignés par un seul caractère.
const SPECIAL_NAMES: &str = "@*?#$!-";
/// Options du shell, montrées par `$-` : celles d'un bash interactif.
const SHELL_OPTIONS: &str = "himBHs";

/// Valeur d'une variable, d'un paramètre positionnel ou d'un paramètre spécial ; `None` s'il n'est pas défini.
pub(super) fn value_of(name: &str, scope: &dyn ExpansionScope) -> Result<Option<SharedText>, Stop> {
    let positional = scope.parameters().positional();
    let value: Option<SharedText> = match name {
        "?" => Some(scope.last_status().to_string().into()),
        "#" => Some(positional.len().to_string().into()),
        "0" => Some(scope.parameters().zero().clone()),
        "@" | "*" => (!positional.is_empty()).then(|| {
            let words: Vec<&str> = positional.iter().map(SharedText::as_str).collect();
            words.join(" ").into()
        }),
        "$" => {
            let pid = scope.shell_pid().ok_or_else(without_number)?;
            Some(pid.to_string().into())
        }
        // Aucune tâche de fond.
        "!" => None,
        "-" => Some(SHELL_OPTIONS.into()),
        "RANDOM" | "SRANDOM" => return Err(random_refused(name)),
        _ if is_number(name) => {
            let index = name.parse::<usize>().ok().and_then(|n| n.checked_sub(1));
            index.and_then(|index| positional.get(index)).cloned()
        }
        _ => scope.variable(name).cloned(),
    };
    Ok(value)
}

/// La table des processus était pleine à l'ouverture du shell.
fn without_number() -> Stop {
    Stop::expansion("bash: (CyberLab) le numéro de processus du shell « $$ » n'est pas simulé")
}

fn random_refused(name: &str) -> Stop {
    Stop::expansion(format!(
        "bash: (CyberLab) ${name} n'est pas simulé : le simulateur est déterministe (choisis toi-même une valeur)"
    ))
}

/// `${…}` : un paramètre, et ce qu'on en fait.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Parameter<'t> {
    pub(super) name: &'t str,
    pub(super) operation: Operation<'t>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Operation<'t> {
    /// `${X}`
    Value,
    /// `${#X}`
    Length,
    /// `${X-mot}` et formes voisines.
    Test {
        test: Test,
        /// Avec `:`, une valeur vide compte comme absente.
        rejects_empty: bool,
        word: &'t str,
    },
    /// `${X#motif}` et formes voisines.
    Remove { removal: Removal, pattern: &'t str },
    /// Tout autre : une forme de bash non simulée, ou une erreur. `text` est ce qui est entre les accolades.
    Refused { text: &'t str, is_bash_form: bool },
}

/// Ce que fait `${X…mot}` selon que `X` est défini ou non.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Test {
    /// `-` : le mot remplace une valeur absente.
    Default,
    /// `=` : de même, et la variable le garde.
    Assign,
    /// `+` : le mot remplace une valeur présente.
    Alternative,
    /// `?` : une valeur absente est une erreur, dont le mot est le message.
    Require,
}

impl<'t> Parameter<'t> {
    /// Lit ce qui est entre les accolades.
    pub(super) fn read(text: &'t str) -> Result<Self, Stop> {
        // `${##}`, `${#-}`, `${#?}` sont des longueurs ; `${#-x}` une valeur par défaut de `$#`.
        if let Some(name) = text.strip_prefix('#')
            && split_name(name).is_some_and(|(_, rest)| rest.is_empty())
            && name != "$"
        {
            return Ok(Self {
                name,
                operation: Operation::Length,
            });
        }
        if text.starts_with('!') && text.len() > 1 {
            return Err(unsupported(text, " (indirection)"));
        }
        let (name, rest) = split_name(text).ok_or_else(|| bad_substitution(text))?;
        let operation = Operation::read(rest).unwrap_or(Operation::Refused {
            text,
            is_bash_form: rest.starts_with([':', '/', '^', ',', '@']),
        });
        Ok(Self { name, operation })
    }

    /// `$@` ou `$*`.
    pub(super) fn is_all(name: &str) -> bool {
        matches!(name, "@" | "*")
    }
}

impl<'t> Operation<'t> {
    /// Vrai si `$@` et `$*` y sont d'abord réunis en un seul texte.
    pub(super) fn joins_parameters(self) -> bool {
        matches!(self, Self::Test { .. } | Self::Remove { .. })
    }

    fn read(text: &'t str) -> Option<Self> {
        if text.is_empty() {
            return Some(Self::Value);
        }
        for (symbol, removal) in [
            ("##", Removal::LongestPrefix),
            ("#", Removal::ShortestPrefix),
            ("%%", Removal::LongestSuffix),
            ("%", Removal::ShortestSuffix),
        ] {
            if let Some(pattern) = text.strip_prefix(symbol) {
                return Some(Self::Remove { removal, pattern });
            }
        }
        let after_colon = text.strip_prefix(':');
        let mut word = after_colon.unwrap_or(text).chars();
        let test = match word.next()? {
            '-' => Test::Default,
            '=' => Test::Assign,
            '+' => Test::Alternative,
            '?' => Test::Require,
            _ => return None,
        };
        Some(Self::Test {
            test,
            rejects_empty: after_colon.is_some(),
            word: word.as_str(),
        })
    }
}

/// Nom de paramètre qui commence `text`, et ce qui le suit.
fn split_name(text: &str) -> Option<(&str, &str)> {
    let first = text.chars().next()?;
    let belongs: fn(char) -> bool = if is_name_start(first) {
        is_name_character
    } else if first.is_ascii_digit() {
        |character| character.is_ascii_digit()
    } else if SPECIAL_NAMES.contains(first) {
        return Some(text.split_at(1));
    } else {
        return None;
    };
    let end = text.find(|character| !belongs(character));
    Some(text.split_at(end.unwrap_or(text.len())))
}

/// Erreur d'[`Operation::Refused`]. Le refus du nom lui-même (`${RANDOM:0:2}`) passe avant celui de la forme ; `$@` et
/// `$*` ne sont jamais refusés.
pub(super) fn refusal(
    name: &str,
    text: &str,
    is_bash_form: bool,
    scope: &dyn ExpansionScope,
) -> Stop {
    if !Parameter::is_all(name)
        && let Err(refused) = value_of(name, scope)
    {
        return refused;
    }
    if is_bash_form {
        unsupported(text, "")
    } else {
        bad_substitution(text)
    }
}

fn bad_substitution(text: &str) -> Stop {
    Stop::expansion(format!("bash: ${{{text}}}: bad substitution"))
}

fn unsupported(text: &str, detail: &str) -> Stop {
    Stop::expansion(format!(
        "bash: (CyberLab) la forme « ${{{text}}} »{detail} n'est pas simulée"
    ))
}

/// Les paramètres positionnels en un seul texte.
pub(super) fn joined(parameters: &[SharedText], separator: &str) -> String {
    let parameters: Vec<&str> = parameters.iter().map(SharedText::as_str).collect();
    parameters.join(separator)
}

/// Ce qui sépare les paramètres dans `"$*"` : le premier caractère d'`IFS`.
pub(super) fn first_separator(scope: &dyn ExpansionScope) -> String {
    let separators = scope.variable("IFS");
    separators.map_or(" ".to_owned(), |separators| {
        separators.chars().take(1).collect()
    })
}
