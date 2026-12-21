//! Syntaxe du shell : d'un texte à son arbre. Rien n'y est développé ni exécuté.

mod ast;
mod cursor;
mod error;
mod escapes;
mod lexer;
mod nesting;
mod parser;
// Les scripts arrivent avec la tâche 6 ; seuls les tests lisent déjà des scripts.
#[cfg_attr(
    not(test),
    expect(dead_code, reason = "lu par les scripts bash (plan 11, tâche 6)")
)]
mod script_reader;
mod segments;
#[cfg(test)]
mod tests;

pub(crate) use ast::{
    Assignment, Command, Connector, Descriptor, Expansion, ForLoop, Pipeline, QuotedPart, Redirect,
    RedirectKind, Script, Segment, SimpleCommand, Word, is_name, is_name_character, is_name_start,
};
pub(crate) use error::SyntaxError;
pub(crate) use escapes::EscapeStyle;
#[cfg(test)]
pub(crate) use script_reader::{ScriptError, ScriptReader};
pub(crate) use segments::parse_operand;

use lexer::{Lexed, Operator, TokenKind};
use parser::Parser;

/// Analyse une ligne tapée, ou le texte d'un `$(…)`, en entier avant toute exécution.
pub(crate) fn parse(text: &str) -> Result<Script, SyntaxError> {
    let lexed = Lexed::read(text);
    if let Some((error, _)) = lexed.failure {
        return Err(error);
    }
    // Les erreurs d'une ligne tapée ne sont pas numérotées.
    Parser::new(lexed.tokens, 1).script()
}

/// Dernier mot ou opérateur d'une ligne, tel qu'écrit : `!$` de l'historique. `None` pour un texte illisible ou
/// sans aucun mot.
pub(crate) fn last_token(text: &str) -> Option<String> {
    let lexed = Lexed::read(text);
    if lexed.failure.is_some() {
        return None;
    }
    match &lexed.tokens.last()?.kind {
        TokenKind::Operator(Operator::NewLine) => Some(String::new()),
        kind => Some(kind.to_string()),
    }
}
