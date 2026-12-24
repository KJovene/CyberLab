//! Lecture d'une expression de `test`, selon le nombre de ses arguments comme le veut POSIX.

use std::cell::Cell;

use super::operand::{is_binary, is_unary};
use crate::commands::CommandContext;

/// Parenthèses et `!` les uns dans les autres.
const MAX_NESTING: u32 = 64;

/// Expression refusée : le message, et le code 2.
pub(super) struct TestError(pub(super) String);

/// Évaluation d'une expression par `test` ou `[`.
pub(super) struct Evaluation<'e, 'c> {
    pub(super) context: &'e CommandContext<'c>,
    command: &'static str,
    /// Travail fait : textes comparés, nombres et chemins lus, en caractères.
    work: Cell<u64>,
}

impl<'e, 'c> Evaluation<'e, 'c> {
    pub(super) fn new(command: &'static str, context: &'e CommandContext<'c>) -> Self {
        Self {
            context,
            command,
            work: Cell::new(0),
        }
    }

    pub(super) fn work(&self) -> u64 {
        self.work.get()
    }

    pub(super) fn note(&self, work: u64) {
        self.work.set(self.work.get() + work);
    }

    /// Jusqu'à quatre arguments, le sens dépend de leur nombre ; au-delà, l'expression est lue en entier.
    pub(super) fn evaluate(&self, arguments: &[String]) -> Result<bool, TestError> {
        match arguments {
            [] => Ok(false),
            [single] => Ok(!single.is_empty()),
            [first, operand] if first == "!" => Ok(operand.is_empty()),
            [operator, operand] if is_unary(operator) => self.unary(operator, operand),
            [first, _] => Err(self.error(&format!("{first}: unary operator expected"))),
            [left, operator, right] if is_binary(operator) => self.binary(left, operator, right),
            [_, operator, _] if operator == "-a" || operator == "-o" => self.general(arguments),
            [first, rest @ ..] if first == "!" && rest.len() <= 3 => Ok(!self.evaluate(rest)?),
            [open, inner, close] if open == "(" && close == ")" => Ok(!inner.is_empty()),
            [_, operator, _] => Err(self.error(&format!("{operator}: binary operator expected"))),
            [open, inner @ .., close] if open == "(" && close == ")" && inner.len() == 2 => {
                self.evaluate(inner)
            }
            _ => self.general(arguments),
        }
    }

    /// Lecture générale : `-o`, moins prioritaire que `-a`, lui-même moins que `!`, et parenthèses.
    fn general(&self, arguments: &[String]) -> Result<bool, TestError> {
        let mut reader = Reader {
            evaluation: self,
            arguments,
            position: 0,
            nesting: 0,
        };
        let value = reader.or()?;
        match arguments.get(reader.position) {
            Some(extra) => Err(self.error(&format!("{extra}: binary operator expected"))),
            None => Ok(value),
        }
    }

    pub(super) fn error(&self, problem: &str) -> TestError {
        TestError(format!("bash: {}: {problem}", self.command))
    }

    pub(super) fn unsupported(&self, operator: &str) -> TestError {
        TestError(format!(
            "(CyberLab) l'opérateur « {operator} » de {} n'est pas simulé.",
            self.command
        ))
    }
}

/// Lecture en cours d'une expression générale.
struct Reader<'r, 'e, 'c> {
    evaluation: &'r Evaluation<'e, 'c>,
    arguments: &'r [String],
    position: usize,
    nesting: u32,
}

impl<'r> Reader<'r, '_, '_> {
    fn or(&mut self) -> Result<bool, TestError> {
        let mut value = self.and()?;
        while self.take("-o") {
            // Les deux côtés sont lus, même si le premier suffit.
            value |= self.and()?;
        }
        Ok(value)
    }

    fn and(&mut self) -> Result<bool, TestError> {
        let mut value = self.not()?;
        while self.take("-a") {
            value &= self.not()?;
        }
        Ok(value)
    }

    fn not(&mut self) -> Result<bool, TestError> {
        if self.take("!") {
            return Ok(!self.nested(Self::not)?);
        }
        self.primary()
    }

    fn primary(&mut self) -> Result<bool, TestError> {
        let evaluation = self.evaluation;
        let Some(first) = self.peek(0) else {
            return Err(evaluation.error("argument expected"));
        };
        if first == "(" {
            self.position += 1;
            let value = self.nested(Self::or)?;
            if !self.take(")") {
                return Err(evaluation.error("`)' expected"));
            }
            return Ok(value);
        }
        if let Some(operator) = self.peek(1).filter(|operator| is_binary(operator)) {
            let right = self.peek(2);
            let right =
                right.ok_or_else(|| evaluation.error(&format!("{operator}: argument expected")))?;
            self.position += 3;
            return evaluation.binary(first, operator, right);
        }
        if is_unary(first) {
            let operand = self.peek(1);
            let operand = operand
                .ok_or_else(|| evaluation.error(&format!("{first}: unary operator expected")))?;
            self.position += 2;
            return evaluation.unary(first, operand);
        }
        self.position += 1;
        Ok(!first.is_empty())
    }

    fn nested(
        &mut self,
        read: fn(&mut Self) -> Result<bool, TestError>,
    ) -> Result<bool, TestError> {
        if self.nesting >= MAX_NESTING {
            let problem = format!(
                "(CyberLab) expression trop imbriquée : {MAX_NESTING} niveaux au plus (parenthèses, !)"
            );
            return Err(self.evaluation.error(&problem));
        }
        self.nesting += 1;
        let value = read(self);
        self.nesting -= 1;
        value
    }

    fn peek(&self, offset: usize) -> Option<&'r str> {
        self.arguments
            .get(self.position + offset)
            .map(String::as_str)
    }

    fn take(&mut self, word: &str) -> bool {
        let is_next = self.peek(0) == Some(word);
        self.position += usize::from(is_next);
        is_next
    }
}
