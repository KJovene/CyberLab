//! Petites formes de la syntaxe de sudoers. Les blancs sont ceux de JavaScript, comme dans le moteur TypeScript.

use std::borrow::Cow;
use std::iter;

use crate::text::{WrittenLines, is_number, is_white_space, trim};

/// Lignes d'un fichier et leur numéro, sans celles qui sont vides. Une ligne qui finit par une barre oblique inverse
/// continue sur la suivante, même vide.
pub(super) fn logical_lines(text: &str) -> impl Iterator<Item = (u64, Cow<'_, str>)> {
    let mut lines = WrittenLines::of(text);
    iter::from_fn(move || {
        let (number, first) = lines.next()?;
        let mut line = Cow::Borrowed(first);
        while line.ends_with('\\') {
            let Some(next) = lines.next_line() else {
                break;
            };
            let line = line.to_mut();
            line.pop();
            line.push(' ');
            line.push_str(next);
        }
        Some((number, line))
    })
}

/// Fichier que demande `@include f`, ou dossier que demande `@includedir d` (vrai) ; « # » est la forme ancienne.
pub(super) fn included_path(line: &str) -> Option<(bool, &str)> {
    let directive = line.strip_prefix(['@', '#'])?;
    let (is_directory, path) = match after_word(directive, "includedir") {
        Some(path) => (true, path),
        None => (false, after_word(directive, "include")?),
    };
    let is_one_word = !path.is_empty() && !path.contains(is_white_space);
    is_one_word.then_some((is_directory, path))
}

/// Vrai pour un « # » seul ou suivi d'un blanc : toute la ligne est un commentaire, et rien d'autre.
pub(super) fn is_plain_comment(line: &str) -> bool {
    let rest = line.strip_prefix('#');
    rest.is_some_and(|rest| rest.chars().next().is_none_or(is_white_space))
}

/// Ligne sans son commentaire. `#1000 ALL=…` n'en est pas un : c'est une règle pour un utilisateur donné par son numéro.
pub(super) fn without_comment(line: &str) -> &str {
    let first_word = line.split(is_white_space).next().unwrap_or(line);
    if first_word.len() < line.len() && numeric_name(first_word).is_some() {
        return line;
    }
    trim(line.split('#').next().unwrap_or(line))
}

/// Une définition d'alias n'a pas d'effet : c'est la règle qui s'en sert qui sera écartée.
pub(super) fn is_alias_definition(line: &str) -> bool {
    ["User", "Runas", "Host", "Cmnd", "Cmd"].iter().any(|kind| {
        let rest = line.strip_prefix(kind);
        rest.is_some_and(|rest| after_word(rest, "_Alias").is_some())
    })
}

/// `Defaults:utilisateur`, `Defaults@machine`… : options qui ne valent que pour certains.
pub(super) fn scoped_defaults(line: &str) -> Option<&str> {
    let scope = line.strip_prefix("Defaults")?;
    if !scope.starts_with([':', '@', '>', '!']) {
        return None;
    }
    line.split(is_white_space).next()
}

/// Utilisateurs et machines, à gauche du « = » d'une règle : deux listes séparées par des blancs.
pub(super) fn split_subjects(left: &str) -> Option<(Vec<String>, Vec<String>)> {
    let compact = left.split(',').map(trim).collect::<Vec<_>>().join(",");
    let mut words = compact.split(is_white_space).filter(|w| !w.is_empty());
    let mut names = || {
        let names = words.next()?.split(',').filter(|name| !name.is_empty());
        Some(names.map(str::to_owned).collect())
    };
    let subjects = (names()?, names()?);
    words.next().is_none().then_some(subjects)
}

pub(super) fn trim_start(text: &str) -> &str {
    text.trim_start_matches(is_white_space)
}

/// Ce qui suit `prefix` et au moins un blanc, sans ces blancs.
pub(super) fn after_word<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    let rest = text.strip_prefix(prefix)?;
    rest.starts_with(is_white_space).then(|| trim_start(rest))
}

/// Découpe sur les virgules, hors des guillemets et des parenthèses : `(alice, bob : ALL)` reste entier. Les parties
/// vides disparaissent.
pub(super) fn split_commas(text: &str) -> Vec<&str> {
    let mut is_quoted = false;
    let mut depth: u32 = 0;
    let parts = text.split(|character| {
        match character {
            '"' => is_quoted = !is_quoted,
            '(' if !is_quoted => depth += 1,
            ')' if !is_quoted => depth = depth.saturating_sub(1),
            _ => {}
        }
        character == ',' && !is_quoted && depth == 0
    });
    parts.map(trim).filter(|part| !part.is_empty()).collect()
}

/// Chiffres d'un nom de la forme `#1000`, qui désigne un utilisateur par son numéro.
pub(super) fn numeric_name(name: &str) -> Option<&str> {
    name.strip_prefix('#').filter(|digits| is_number(digits))
}

/// Vrai pour un nom en majuscules, réservé aux alias ; `ALL` n'en est pas un.
pub(super) fn is_alias(name: &str) -> bool {
    let is_allowed = |byte: u8| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_';
    name != "ALL"
        && name.starts_with(|first: char| first.is_ascii_uppercase())
        && name.bytes().all(is_allowed)
}

/// Pourquoi un nom d'utilisateur, de groupe ou de machine n'est pas simulé ; `None` s'il l'est.
pub(super) fn unsupported_name(name: &str) -> Option<String> {
    let bare = name.strip_prefix('%').unwrap_or(name);
    if name.starts_with('!') {
        Some(format!("négation « {name} »"))
    } else if bare.starts_with(['+', ':', '#']) {
        Some(format!("nom « {name} »"))
    } else if is_alias(bare) {
        Some(format!("alias « {name} »"))
    } else {
        None
    }
}

/// Option de `Defaults`, écrite comme `sudo -l` la montre : `nom=valeur`, sans guillemets, « : » protégés.
pub(super) fn default_option(option: &str) -> String {
    let Some((name, operator, value)) = split_assignment(option) else {
        return option.to_owned();
    };
    let quoted = value.strip_prefix('"').and_then(|v| v.strip_suffix('"'));
    let value = quoted.unwrap_or(value).replace(':', "\\:");
    format!("{name}{operator}{value}")
}

/// Sépare `nom = valeur`, `nom += valeur` et `nom -= valeur` au premier opérateur qui suit un nom sans blanc.
fn split_assignment(option: &str) -> Option<(&str, &str, &str)> {
    let name_end = option.find(is_white_space).unwrap_or(option.len());
    let ends = option.char_indices().map(|(start, c)| start + c.len_utf8());
    for end in ends.take_while(|end| *end <= name_end) {
        let (name, rest) = option.split_at(end);
        let rest = trim_start(rest);
        for operator in ["=", "+=", "-="] {
            if let Some(value) = rest.strip_prefix(operator) {
                return Some((name, operator, trim_start(value)));
            }
        }
    }
    None
}
