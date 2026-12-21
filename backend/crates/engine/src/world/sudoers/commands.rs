//! Commandes d'une règle, à droite du « = » : `(root) NOPASSWD: /usr/bin/id, !/usr/bin/su`.

use super::entry::{RunAs, SudoEntry, SudoGrant};
use super::syntax::{is_alias, split_commas, trim_start, unsupported_name};
use crate::text::{is_white_space, trim};

/// Étiquettes qui peuvent précéder une commande ; seules les deux premières ont un effet.
const TAGS: [&str; 14] = [
    "NOPASSWD",
    "PASSWD",
    "NOEXEC",
    "EXEC",
    "SETENV",
    "NOSETENV",
    "LOG_INPUT",
    "NOLOG_INPUT",
    "LOG_OUTPUT",
    "NOLOG_OUTPUT",
    "MAIL",
    "NOMAIL",
    "FOLLOW",
    "NOFOLLOW",
];

/// Lit les commandes d'une règle. Une parenthèse et une étiquette valent aussi pour les commandes qui suivent. L'erreur
/// dit quelle forme n'est pas simulée.
pub(super) fn parse_grants(commands: &str) -> Result<Vec<SudoGrant>, String> {
    let mut grants = Vec::new();
    let mut current = SudoGrant {
        run_as: None,
        entries: Vec::new(),
    };
    let mut is_passwordless = false;
    for item in split_commas(commands) {
        let mut item = item;
        if item.starts_with('(') {
            let (run_as, rest) = split_run_as(item).ok_or("parenthèse non fermée")?;
            let mut names = run_as.users.iter().chain(&run_as.groups);
            if let Some(reason) = names.find_map(|name| unsupported_name(name)) {
                return Err(reason);
            }
            grants.push(current);
            current = SudoGrant {
                run_as: Some(run_as),
                entries: Vec::new(),
            };
            item = rest;
        }
        while let Some((tag, rest)) = split_tag(item) {
            match tag {
                "NOPASSWD" => is_passwordless = true,
                "PASSWD" => is_passwordless = false,
                _ => {}
            }
            item = rest;
        }
        if item.is_empty() {
            continue;
        }
        let negated = item.strip_prefix('!').map(trim);
        let command = negated.unwrap_or(item);
        if command != "ALL" && !command.starts_with('/') {
            return Err(format!("commande « {item} » (alias ou chemin relatif)"));
        }
        current.entries.push(SudoEntry {
            is_passwordless,
            is_negated: negated.is_some(),
            command: command.to_owned(),
        });
    }
    grants.push(current);
    grants.retain(|grant| !grant.entries.is_empty());
    Ok(grants)
}

/// Lit `(utilisateurs : groupes)` en tête d'une commande, et renvoie aussi ce qui suit ; `None` si la parenthèse n'est
/// pas fermée.
fn split_run_as(item: &str) -> Option<(RunAs, &str)> {
    let (inside, rest) = item.strip_prefix('(')?.split_once(')')?;
    let mut lists = inside.split(':').map(|list| match trim(list) {
        "" => Vec::new(),
        names => names.split(',').map(|name| trim(name).to_owned()).collect(),
    });
    let users = lists.next().unwrap_or_default();
    let groups = lists.next().unwrap_or_default();
    Some((RunAs { users, groups }, trim(rest)))
}

/// Sépare une étiquette connue de ce qui la suit : `NOPASSWD: /bin/ls`.
fn split_tag(item: &str) -> Option<(&'static str, &str)> {
    TAGS.into_iter().find_map(|tag| {
        let rest = trim_start(item.strip_prefix(tag)?);
        Some((tag, trim_start(rest.strip_prefix(':')?)))
    })
}

/// Retire toutes les étiquettes de tête, connues ou non.
fn without_tags(mut item: &str) -> &str {
    let is_tag = |character: char| character.is_ascii_uppercase() || character == '_';
    loop {
        let after_tag = trim_start(item.trim_start_matches(is_tag));
        match after_tag.strip_prefix(':') {
            Some(rest) if item.starts_with(is_tag) => item = trim_start(rest),
            _ => return item,
        }
    }
}

/// Vrai si les commandes d'une règle peuvent en interdire une : `!commande`, ou un alias, qui peut en cacher une.
pub(super) fn may_restrict(commands: &str) -> bool {
    let commands = without_parentheses(commands);
    split_commas(&commands).into_iter().any(|item| {
        let command = without_tags(item);
        command.contains('!') || is_alias(command)
    })
}

fn without_parentheses(text: &str) -> String {
    let mut kept = String::new();
    let mut rest = text;
    while let Some((before, inside)) = rest.split_once('(') {
        let Some((_, after)) = inside.split_once(')') else {
            break;
        };
        kept.push_str(before);
        rest = after;
    }
    kept + rest
}

/// Vrai si une règle continue après un « : » pour une autre machine : `a = x : b = y`.
pub(super) fn names_several_machines(commands: &str) -> bool {
    let is_end = |c: char| is_white_space(c) || "=:,()".contains(c);
    commands.split(':').skip(1).any(|part| {
        let part = trim_start(part);
        let rest = part.trim_start_matches(|c| !is_end(c));
        rest.len() < part.len() && trim_start(rest).starts_with('=')
    })
}
