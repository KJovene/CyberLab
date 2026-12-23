//! `~`, `~utilisateur`, `~+` et `~-` : remplacés par un dossier, au début d'un mot.

use super::piece::Piece;
use super::scope::ExpansionScope;
use crate::shell::SharedText;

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

/// Dans la valeur d'une affectation, un tilde compte aussi après chaque `:` (`PATH=~/bin:~/x`).
pub(super) fn expand_assignment(pieces: Vec<Piece>, scope: &dyn ExpansionScope) -> Vec<Piece> {
    let last = pieces.len().saturating_sub(1);
    let mut expanded = Vec::with_capacity(pieces.len());
    for (index, piece) in pieces.into_iter().enumerate() {
        let Piece::Literal(text) = &piece else {
            expanded.push(piece);
            continue;
        };
        let mut parts = text.split(':').enumerate().peekable();
        while let Some((position, part)) = parts.next() {
            if position > 0 {
                expanded.push(Piece::Literal(":".to_owned()));
            }
            let is_start = position > 0 || index == 0;
            let has_more = parts.peek().is_none() && index != last;
            match split(part, has_more, scope).filter(|_| is_start) {
                Some((directory, rest)) => {
                    expanded.push(Piece::Directory(directory));
                    expanded.push(Piece::Literal(rest.to_owned()));
                }
                None => expanded.push(Piece::Literal(part.to_owned())),
            }
        }
    }
    expanded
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
