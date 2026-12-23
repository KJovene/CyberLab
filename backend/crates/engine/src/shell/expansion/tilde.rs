//! `~`, `~utilisateur`, `~+` et `~-` : remplacés par un dossier, au début d'un mot.

use super::piece::Piece;
use super::scope::ExpansionScope;
use crate::limits::cost;
use crate::shell::SharedText;
use crate::shell::stop::Stop;

/// Travail de chercher le dossier d'un tilde et de le mettre à sa place : voir [`ExpansionScope::charge`].
const TILDE_COST: u64 = 16;

/// Remplace le tilde qui commence un mot. Le nom qui le suit s'arrête au premier `/` et ne contient ni guillemet ni `$`.
pub(super) fn expand(pieces: Vec<Piece>, scope: &dyn ExpansionScope) -> Vec<Piece> {
    let has_more = pieces.len() > 1;
    let Some(Piece::Literal(text)) = pieces.first() else {
        return pieces;
    };
    let Some((directory, rest)) = split(text, has_more, scope) else {
        return pieces;
    };
    let mut expanded = vec![Piece::Directory(directory)];
    if !rest.is_empty() {
        expanded.push(Piece::Literal(rest.to_owned()));
    }
    expanded.extend(pieces.into_iter().skip(1));
    expanded
}

/// Dans la valeur d'une affectation, un tilde compte aussi après chaque `:` (`PATH=~/bin:~/x`). Ce qui sépare deux tildes
/// reste d'un seul tenant.
pub(super) fn expand_assignment(
    pieces: Vec<Piece>,
    scope: &mut dyn ExpansionScope,
) -> Result<Vec<Piece>, Stop> {
    let last = pieces.len().saturating_sub(1);
    let mut expanded = Vec::with_capacity(pieces.len());
    for (index, piece) in pieces.into_iter().enumerate() {
        let text = match &piece {
            Piece::Literal(text) if text.contains('~') => text,
            _ => {
                expanded.push(piece);
                continue;
            }
        };
        scope.charge(cost::read(text.len()))?;
        // Début du texte à rendre tel quel, et de la partie examinée.
        let mut kept = 0;
        let mut start = 0;
        for part in text.split(':') {
            let end = start + part.len();
            let can_expand = part.starts_with('~') && (start > 0 || index == 0);
            if can_expand {
                scope.charge(TILDE_COST)?;
                let has_more = end == text.len() && index != last;
                if let Some((directory, rest)) = split(part, has_more, scope) {
                    expanded.push(Piece::Literal(text[kept..start].to_owned()));
                    expanded.push(Piece::Directory(directory));
                    kept = end - rest.len();
                }
            }
            start = end + 1;
        }
        expanded.push(Piece::Literal(text[kept..].to_owned()));
    }
    Ok(expanded)
}

/// Dossier désigné par le tilde qui commence `text`, et ce qui le suit. `has_more` : le mot continue après `text`.
fn split<'t>(
    text: &'t str,
    has_more: bool,
    scope: &dyn ExpansionScope,
) -> Option<(SharedText, &'t str)> {
    let named = text.strip_prefix('~')?;
    let (name, rest) = match named.find('/') {
        Some(end) => named.split_at(end),
        None if has_more => return None,
        None => (named, ""),
    };
    Some((directory(name, scope)?, rest))
}

fn directory(name: &str, scope: &dyn ExpansionScope) -> Option<SharedText> {
    let variable = |name: &str| scope.variable(name).cloned();
    match name {
        "" => Some(variable("HOME").unwrap_or_else(|| scope.home().into())),
        _ if name == scope.credentials().user() => Some(scope.home().into()),
        "root" => Some("/root".into()),
        "+" => Some(variable("PWD").unwrap_or_else(|| scope.directory().into())),
        "-" => variable("OLDPWD"),
        _ => None,
    }
}
