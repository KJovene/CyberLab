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

/// Jetons d'un texte, jusqu'à sa fin ou jusqu'au premier mot illisible.
#[derive(Debug)]
pub(super) struct Lexed {
    pub(super) tokens: Vec<Token>,
    /// Ce qui a arrêté la lecture, et la ligne où commence le mot fautif.
    pub(super) failure: Option<(SyntaxError, u64)>,
}

impl Lexed {
    pub(super) fn read(text: &str) -> Self {
        let mut lexer = Lexer {
            cursor: Cursor::new(text),
            line: 1,
            counted: 0,
        };
        let mut tokens = Vec::new();
        let failure = loop {
            match lexer.next_token() {
                Ok(Some(token)) => tokens.push(token),
                Ok(None) => break None,
                Err(error) => break Some((error, lexer.line)),
            }
        };
        Self { tokens, failure }
    }
}

struct Lexer<'a> {
    cursor: Cursor<'a>,
    /// Ligne du dernier jeton commencé.
    line: u64,
    /// Position jusqu'où les retours à la ligne sont comptés dans `line`.
    counted: usize,
}

impl Lexer<'_> {
    fn next_token(&mut self) -> Result<Option<Token>, SyntaxError> {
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
