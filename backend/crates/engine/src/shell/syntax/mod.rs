//! Syntaxe du shell : d'un texte à son arbre. Rien n'y est développé ni exécuté.

mod ast;
mod cursor;
mod error;
mod escapes;
mod lexer;
mod nesting;
mod parser;
mod script_reader;
mod segments;
#[cfg(test)]
mod tests;
mod tokens;

pub(crate) use ast::{
    Assignment, Command, Connector, Descriptor, Expansion, ForLoop, Pipeline, QuotedPart, Redirect,
    RedirectKind, Script, Segment, SimpleCommand, Word, is_name, is_name_character, is_name_start,
    name_length,
};
pub(crate) use error::SyntaxError;
pub(crate) use escapes::EscapeStyle;
pub(crate) use script_reader::{ScriptError, ScriptReader};
pub(crate) use segments::parse_operand;

use lexer::{Operator, TokenKind};
use parser::Parser;
use tokens::Tokens;

/// Analyse une ligne tapée, ou le texte d'un `$(…)`, en entier avant toute exécution.
pub(crate) fn parse(text: &str) -> Result<Script, SyntaxError> {
    let mut work = 0;
    parse_counting(text, &mut work)
}

/// Comme `parse`, en ajoutant à `work` le travail de lecture : un script peut répéter un très long `$(…)`.
pub(crate) fn parse_counting(text: &str, work: &mut u64) -> Result<Script, SyntaxError> {
    let mut tokens = Tokens::read_all(text);
    *work += tokens.take_work();
    if let Some((error, _)) = tokens.failure() {
        return Err(error.clone());
    }
    // Les erreurs d'une ligne tapée ne sont pas numérotées.
    Parser::new(tokens, 1).script()
}

/// Dernier mot ou opérateur d'une ligne, tel qu'écrit : `!$` de l'historique. `None` pour un texte illisible ou
/// sans aucun mot.
pub(crate) fn last_token(text: &str) -> Option<String> {
    let tokens = Tokens::read_all(text);
    if tokens.failure().is_some() {
        return None;
    }
    match &tokens.last()?.kind {
        TokenKind::Operator(Operator::NewLine) => Some(String::new()),
        kind => Some(kind.to_string()),
    }
}
