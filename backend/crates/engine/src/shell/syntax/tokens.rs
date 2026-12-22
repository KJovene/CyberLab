//! Jetons d'un texte, lus au fur et à mesure de l'analyse, et ce que leur lecture coûte.

use std::collections::VecDeque;

use super::error::SyntaxError;
use super::lexer::{Lexer, Token};
use crate::shell::reading_work::cost_of_text;

/// Jetons lus d'avance : l'analyse regarde celui qui vient et, pour `nom()`, le suivant.
const LOOK_AHEAD: usize = 2;

/// Suite des jetons d'un texte, jusqu'à sa fin ou jusqu'au premier mot illisible.
///
/// Un script lu ainsi ne garde que ses deux prochains jetons, et une ligne fautive ne fait pas lire la suite.
#[derive(Debug)]
pub(super) struct Tokens<'t> {
    /// `None` une fois le texte fini, ou après un mot illisible.
    lexer: Option<Lexer<'t>>,
    ahead: VecDeque<Token>,
    failure: Option<(SyntaxError, u64)>,
    work: u64,
}

impl<'t> Tokens<'t> {
    /// Jetons lus à mesure que l'analyse avance.
    pub(super) fn new(text: &'t str) -> Self {
        let mut tokens = Self {
            lexer: Some(Lexer::new(text)),
            ahead: VecDeque::with_capacity(LOOK_AHEAD),
            failure: None,
            work: cost_of_text(text),
        };
        tokens.look_ahead();
        tokens
    }

    /// Jetons tous lus d'avance : un mot illisible se sait avant toute analyse.
    pub(super) fn read_all(text: &'t str) -> Self {
        let mut tokens = Self::new(text);
        while tokens.read_one() {}
        tokens
    }

    pub(super) fn first(&self) -> Option<&Token> {
        self.ahead.front()
    }

    pub(super) fn second(&self) -> Option<&Token> {
        self.ahead.get(1)
    }

    /// Dernier jeton lu et pas encore pris.
    pub(super) fn last(&self) -> Option<&Token> {
        self.ahead.back()
    }

    pub(super) fn take(&mut self) -> Option<Token> {
        let token = self.ahead.pop_front();
        self.look_ahead();
        token
    }

    /// Mot illisible qui a arrêté la lecture, et la ligne où il commence.
    pub(super) fn failure(&self) -> Option<&(SyntaxError, u64)> {
        self.failure.as_ref()
    }

    /// Travail de lecture depuis le dernier appel.
    pub(super) fn take_work(&mut self) -> u64 {
        std::mem::take(&mut self.work)
    }

    fn look_ahead(&mut self) {
        while self.ahead.len() < LOOK_AHEAD && self.read_one() {}
    }

    /// Lit un jeton de plus ; faux s'il n'y en a plus.
    fn read_one(&mut self) -> bool {
        let Some(lexer) = &mut self.lexer else {
            return false;
        };
        let start = lexer.position();
        match lexer.next_token() {
            Ok(Some(token)) => {
                self.work += token.work();
                self.ahead.push_back(token);
                return true;
            }
            Ok(None) => {}
            Err(error) => {
                // Les morceaux du mot sont perdus, sans être comptés : deux octets au moins pour chacun.
                self.work += (lexer.position() - start) as u64 / 2;
                self.failure = Some((error, lexer.line()));
            }
        }
        self.lexer = None;
        false
    }
}

#[cfg(test)]
impl<'t> IntoIterator for &'t Tokens<'_> {
    type Item = &'t Token;
    type IntoIter = std::collections::vec_deque::Iter<'t, Token>;

    fn into_iter(self) -> Self::IntoIter {
        self.ahead.iter()
    }
}
