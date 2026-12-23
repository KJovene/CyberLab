//! Développement des mots, dans l'ordre de bash : accolades, tilde, paramètres et substitutions, découpage selon `IFS`,
//! motifs de chemins. Ce qui dépend du shell passe par [`ExpansionScope`].

mod arithmetic;
mod braces;
mod bracket;
mod expander;
mod fields;
mod globbing;
mod parameters;
mod pattern;
mod pattern_text;
mod piece;
mod range_set;
mod removal;
mod scope;
#[cfg(test)]
mod tests;
mod tilde;

pub(crate) use arithmetic::ArithmeticError;
#[cfg(test)]
pub(crate) use pattern_text::scans;
pub(crate) use scope::{ExpansionScope, ExpansionWork, Parameters, Production};

use expander::Expander;
use fields::{Field, MAX_WORDS, WORD_LIMIT};
use piece::Piece;

use super::shared_text::SharedText;
use super::stop::Stop;
use super::syntax::{Assignment, Word};

/// Caractères d'un chemin au plus (`PATH_MAX`) : un motif plus long ne correspond à rien.
const MAX_PATTERN_LENGTH: usize = 4096;
/// Travail de former un mot, en plus de son texte : voir [`ExpansionScope::charge`].
const WORD_COST: u64 = 8;
/// Mots entre deux vérifications du budget.
const WORDS_PER_CHECK: usize = 64;

/// Mots d'une commande, ou d'une liste de `for`, prêts à être employés.
pub(crate) fn expand_words(
    words: &[Word],
    scope: &mut dyn ExpansionScope,
) -> Result<Vec<String>, Stop> {
    let mut expanded = Vec::new();
    for word in words {
        let pieces = Piece::read_all(word.segments(), &mut scope.work().reading)?;
        for pieces in braces::expand(pieces, scope)? {
            let pieces = tilde::expand(pieces, scope);
            for field in Expander::new(scope).split(pieces)? {
                if expanded.len() % WORDS_PER_CHECK == WORDS_PER_CHECK - 1 {
                    scope.check_budget()?;
                }
                scope.charge(WORD_COST)?;
                expand_field(field, scope, &mut expanded)?;
                if expanded.len() > MAX_WORDS {
                    return Err(WORD_LIMIT.into());
                }
            }
        }
    }
    Ok(expanded)
}

/// Ajoute les chemins qui correspondent à un mot, ou le mot tel quel s'il n'y en a pas.
fn expand_field(
    field: Field,
    scope: &mut dyn ExpansionScope,
    expanded: &mut Vec<String>,
) -> Result<(), Stop> {
    if field.text.has_wildcard() && !field.text.is_longer_than(MAX_PATTERN_LENGTH) {
        let paths = globbing::matching_paths(&field.text, scope)?;
        if !paths.is_empty() {
            expanded.extend(paths);
            return Ok(());
        }
    }
    expanded.push(field.text.into_text());
    Ok(())
}

/// Valeur d'une affectation : ni découpée, ni soumise aux motifs.
pub(crate) fn expand_assignment(
    assignment: &Assignment,
    scope: &mut dyn ExpansionScope,
) -> Result<SharedText, Stop> {
    let pieces = Piece::read_all(&assignment.value, &mut scope.work().reading)?;
    let pieces = tilde::expand_assignment(pieces, scope)?;
    Expander::new(scope).join(pieces)
}
