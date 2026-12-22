//! Découpage d'un texte en mots, opérateurs et redirections.

use std::fmt;

use super::ast::{Segment, Word};
use super::cursor::Cursor;
use super::error::SyntaxError;
use super::segments::read_word;
use crate::text::is_number;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Operator {
    Semicolon,
    DoubleSemicolon,
    Background,
    And,
    Pipe,
    Or,
    PipeWithErrors,
    OpenParenthesis,
    CloseParenthesis,
    NewLine,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum RedirectOperator {
    Input,
    Output,
    Append,
    /// `>|` : comme `>`.
    Clobber,
    Duplicate,
    OutputAndErrors,
    AppendOutputAndErrors,
    HereDocument,
    HereString,
    DuplicateInput,
    ReadWrite,
}

/// Écriture de chaque opérateur ; ceux qui commencent par un autre viennent avant lui.
const OPERATORS: [(&str, Operator); 10] = [
    (";;", Operator::DoubleSemicolon),
    (";", Operator::Semicolon),
    ("&&", Operator::And),
    ("&", Operator::Background),
    ("||", Operator::Or),
    ("|&", Operator::PipeWithErrors),
    ("|", Operator::Pipe),
    ("(", Operator::OpenParenthesis),
    (")", Operator::CloseParenthesis),
    ("\n", Operator::NewLine),
];
/// Premiers caractères des opérateurs et des redirections.
const SYMBOL_STARTS: [char; 8] = [';', '&', '|', '(', ')', '\n', '<', '>'];
const REDIRECT_OPERATORS: [(&str, RedirectOperator); 11] = [
    ("&>>", RedirectOperator::AppendOutputAndErrors),
    ("&>", RedirectOperator::OutputAndErrors),
    ("<<<", RedirectOperator::HereString),
    ("<<", RedirectOperator::HereDocument),
    ("<&", RedirectOperator::DuplicateInput),
    ("<>", RedirectOperator::ReadWrite),
    ("<", RedirectOperator::Input),
    (">>", RedirectOperator::Append),
    (">&", RedirectOperator::Duplicate),
    (">|", RedirectOperator::Clobber),
    (">", RedirectOperator::Output),
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum TokenKind {
    Word(Word),
    Operator(Operator),
    /// `descriptor` : numéro collé devant l'opérateur, comme dans `2>`.
    Redirect {
        operator: RedirectOperator,
        descriptor: Option<u64>,
    },
}

/// Le texte du jeton, comme bash l'écrit dans ses messages.
impl fmt::Display for TokenKind {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Word(word) => formatter.write_str(word.raw()),
            Self::Operator(Operator::NewLine) => formatter.write_str("newline"),
            Self::Operator(operator) => formatter.write_str(written(&OPERATORS, *operator)),
            Self::Redirect {
                operator,
                descriptor,
            } => {
                if let Some(descriptor) = descriptor {
                    write!(formatter, "{descriptor}")?;
                }
                operator.fmt(formatter)
            }
        }
    }
}

impl fmt::Display for RedirectOperator {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(written(&REDIRECT_OPERATORS, *self))
    }
}

fn written<T: Copy + PartialEq>(table: &[(&'static str, T)], operator: T) -> &'static str {
    let entry = table.iter().find(|(_, candidate)| *candidate == operator);
    entry.map_or("", |(text, _)| text)
}

fn take_operator<T: Copy>(cursor: &mut Cursor<'_>, table: &[(&str, T)]) -> Option<T> {
    let entry = table.iter().find(|(text, _)| cursor.take_text(text));
    entry.map(|(_, operator)| *operator)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Token {
    pub(super) kind: TokenKind,
    /// Ligne du texte où il commence, à partir de 1.
    pub(super) line: u64,
}

impl Token {
    /// Travail de sa lecture et de son analyse : une unité, et une par morceau de mot.
    pub(super) fn work(&self) -> u64 {
        match &self.kind {
            TokenKind::Word(word) => 1 + word.piece_count(),
            TokenKind::Operator(_) | TokenKind::Redirect { .. } => 1,
        }
    }
}

/// Lit les jetons d'un texte, de gauche à droite.
#[derive(Debug)]
pub(super) struct Lexer<'a> {
    cursor: Cursor<'a>,
    /// Ligne du dernier jeton commencé.
    line: u64,
    /// Position jusqu'où les retours à la ligne sont comptés dans `line`.
    counted: usize,
}

impl<'a> Lexer<'a> {
    pub(super) fn new(text: &'a str) -> Self {
        Self {
            cursor: Cursor::new(text),
            line: 1,
            counted: 0,
        }
    }

    /// Position en octets.
    pub(super) fn position(&self) -> usize {
        self.cursor.position()
    }

    /// Ligne du dernier jeton commencé, illisible ou non.
    pub(super) fn line(&self) -> u64 {
        self.line
    }

    /// Jeton suivant ; `None` à la fin du texte. Rien ne se lit après un mot illisible.
    pub(super) fn next_token(&mut self) -> Result<Option<Token>, SyntaxError> {
        self.skip_blanks();
        if self.cursor.peek().is_none() {
            return Ok(None);
        }
        self.count_lines();
        if let Some(token) = self.take_symbol() {
            return Ok(Some(token));
        }
        let start = self.cursor.position();
        let segments = read_word(&mut self.cursor)?;
        // Un mot fait seulement de chiffres et collé à l'opérateur est un numéro de descripteur.
        if self.cursor.rest().starts_with(['<', '>'])
            && let Some(descriptor) = descriptor(&segments)
        {
            self.count_lines();
            return Ok(self.take_redirect(Some(descriptor)));
        }
        let raw = self.cursor.between(start, self.cursor.position());
        Ok(Some(self.token(TokenKind::Word(Word::new(raw, segments)))))
    }

    fn take_symbol(&mut self) -> Option<Token> {
        // La plupart des jetons sont des mots : les tables ne sont lues que pour les autres.
        if !self.cursor.rest().starts_with(SYMBOL_STARTS) {
            return None;
        }
        self.take_redirect(None).or_else(|| {
            let operator = take_operator(&mut self.cursor, &OPERATORS)?;
            Some(self.token(TokenKind::Operator(operator)))
        })
    }

    fn take_redirect(&mut self, descriptor: Option<u64>) -> Option<Token> {
        let operator = take_operator(&mut self.cursor, &REDIRECT_OPERATORS)?;
        Some(self.token(TokenKind::Redirect {
            operator,
            descriptor,
        }))
    }

    fn token(&self, kind: TokenKind) -> Token {
        Token {
            kind,
            line: self.line,
        }
    }

    /// Passe les espaces, les lignes continuées par `\` et les commentaires.
    fn skip_blanks(&mut self) {
        loop {
            self.cursor.take_while(|c| c == ' ' || c == '\t');
            if self.cursor.peek() == Some('#') {
                self.cursor.take_while(|c| c != '\n');
            } else if !self.cursor.take_text("\\\n") {
                return;
            }
        }
    }

    /// Met `line` à la ligne de la position courante. Le texte n'est parcouru qu'une fois en tout.
    fn count_lines(&mut self) {
        let position = self.cursor.position();
        let passed = self.cursor.between(self.counted, position);
        for _ in passed.matches('\n') {
            self.line += 1;
        }
        self.counted = position;
    }
}

fn descriptor(segments: &[Segment]) -> Option<u64> {
    match segments {
        [Segment::Literal(digits)] if is_number(digits) => Some(digits.parse().unwrap_or(u64::MAX)),
        _ => None,
    }
}
