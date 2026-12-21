use std::iter::Peekable;
use std::str::CharIndices;

use super::error::{LineError, Unported};

/// Mot d'une ligne de commande.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Word<'a> {
    /// Tel qu'écrit, guillemets compris.
    pub(super) raw: &'a str,
    /// Tel que la commande le reçoit.
    pub(super) text: String,
}

/// Découpe une ligne en mots, comme bash : espaces et tabulations, guillemets, échappements. Toute autre
/// syntaxe est refusée.
pub(super) fn split_words(line: &str) -> Result<Vec<Word<'_>>, LineError> {
    let mut lexer = Lexer {
        line,
        characters: line.char_indices().peekable(),
    };
    let mut words = Vec::new();
    while let Some(word) = lexer.next_word()? {
        words.push(word);
    }
    Ok(words)
}

struct Lexer<'a> {
    line: &'a str,
    characters: Peekable<CharIndices<'a>>,
}

impl<'a> Lexer<'a> {
    fn next_word(&mut self) -> Result<Option<Word<'a>>, LineError> {
        while self.take_if(is_separator).is_some() {}
        let Some(first) = self.peek() else {
            return Ok(None);
        };
        if first == '#' {
            return Err(Unported::Comment.into());
        }
        let start = self.position();
        let mut text = String::new();
        // Accolades ouvertes, hors guillemets.
        let mut open_braces = 0_u32;
        while let Some(character) = self.take_if(|c| !is_separator(c)) {
            match character {
                '\'' => self.read_single_quoted(&mut text)?,
                '"' => self.read_double_quoted(&mut text)?,
                '\\' => text.push(self.read_escaped()?),
                '$' => {
                    if matches!(self.peek(), Some('\'' | '"')) {
                        return Err(Unported::SpecialQuotes.into());
                    }
                    self.refuse_expansion()?;
                    text.push('$');
                }
                '{' => {
                    open_braces += 1;
                    text.push('{');
                }
                '}' => {
                    open_braces = open_braces.saturating_sub(1);
                    text.push('}');
                }
                ',' if open_braces > 0 => return Err(Unported::Braces.into()),
                '.' if open_braces > 0 && self.peek() == Some('.') => {
                    return Err(Unported::Braces.into());
                }
                _ => {
                    if let Some(syntax) = self.unported_syntax(character) {
                        return Err(syntax.into());
                    }
                    text.push(character);
                }
            }
        }
        if text.starts_with('~') {
            return Err(Unported::Tilde.into());
        }
        let raw = &self.line[start..self.position()];
        Ok(Some(Word { raw, text }))
    }

    /// Syntaxe annoncée par un caractère sans protection.
    fn unported_syntax(&mut self, character: char) -> Option<Unported> {
        match (character, self.peek()) {
            ('|', Some('|')) | ('&', Some('&')) | (';', _) => Some(Unported::CommandList),
            ('|', _) => Some(Unported::Pipe),
            ('&', Some('>')) | ('<' | '>', _) => Some(Unported::Redirection),
            ('&', _) => Some(Unported::Background),
            ('(' | ')', _) => Some(Unported::Subshell),
            ('`', _) => Some(Unported::Expansion),
            ('*' | '?' | '[' | ']', _) => Some(Unported::Pattern),
            ('\n', _) => Some(Unported::LineBreak),
            _ => None,
        }
    }

    fn read_single_quoted(&mut self, text: &mut String) -> Result<(), LineError> {
        loop {
            match self.take().ok_or(LineError::UnclosedQuote('\''))? {
                '\'' => return Ok(()),
                '\n' => return Err(Unported::LineBreak.into()),
                character => text.push(character),
            }
        }
    }

    fn read_double_quoted(&mut self, text: &mut String) -> Result<(), LineError> {
        loop {
            match self.take().ok_or(LineError::UnclosedQuote('"'))? {
                '"' => return Ok(()),
                '\n' => return Err(Unported::LineBreak.into()),
                '`' => return Err(Unported::Expansion.into()),
                '$' => {
                    self.refuse_expansion()?;
                    text.push('$');
                }
                // La barre oblique inverse ne protège que ces caractères ; devant un autre, elle reste.
                '\\' => match self.take_if(|c| matches!(c, '"' | '\\' | '$' | '`')) {
                    Some(protected) => text.push(protected),
                    None => text.push('\\'),
                },
                character => text.push(character),
            }
        }
    }

    /// Caractère qui suit une barre oblique inverse hors guillemets ; en fin de ligne, elle reste.
    fn read_escaped(&mut self) -> Result<char, LineError> {
        match self.take() {
            Some('\n') => Err(Unported::LineBreak.into()),
            Some(character) => Ok(character),
            None => Ok('\\'),
        }
    }

    /// Refuse `$X`, `${X}`, `$(…)`, `$?`… ; un `$` suivi d'autre chose n'est qu'un caractère.
    fn refuse_expansion(&mut self) -> Result<(), LineError> {
        let is_expansion = |c: char| c.is_ascii_alphanumeric() || "_{(?#@*$!-".contains(c);
        if self.peek().is_some_and(is_expansion) {
            return Err(Unported::Expansion.into());
        }
        Ok(())
    }

    fn peek(&mut self) -> Option<char> {
        self.characters.peek().map(|(_, character)| *character)
    }

    fn take(&mut self) -> Option<char> {
        self.characters.next().map(|(_, character)| character)
    }

    fn take_if(&mut self, accepts: impl Fn(char) -> bool) -> Option<char> {
        let next = self
            .characters
            .next_if(|(_, character)| accepts(*character));
        next.map(|(_, character)| character)
    }

    fn position(&mut self) -> usize {
        let next = self.characters.peek();
        next.map_or(self.line.len(), |(position, _)| *position)
    }
}

fn is_separator(character: char) -> bool {
    character == ' ' || character == '\t'
}
