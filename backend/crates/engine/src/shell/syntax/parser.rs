use super::ast::{
    Assignment, Command, Connector, Descriptor, ForLoop, ListItem, Pipeline, Redirect,
    RedirectKind, Script, SimpleCommand, Word, is_name,
};
use super::error::SyntaxError;
use super::lexer::{Operator, RedirectOperator, TokenKind};
use super::tokens::Tokens;

/// Boucles `for` ouvertes les unes dans les autres : leur analyse et leur exécution sont récursives.
pub(super) const MAX_LOOP_NESTING: usize = 32;

/// Mots que bash comprend lui-même en tête de commande, et qui ne sont pas simulés.
const UNSUPPORTED_KEYWORDS: [&str; 18] = [
    "while", "until", "if", "then", "else", "elif", "fi", "case", "esac", "select", "function",
    "time", "coproc", "{", "}", "!", "[[", "]]",
];

/// Construit l'arbre d'une suite de jetons, lus de gauche à droite.
#[derive(Debug)]
pub(super) struct Parser<'t> {
    tokens: Tokens<'t>,
    /// Boucles `for` ouvertes autour de la position courante.
    open_loops: usize,
    /// Ligne d'une erreur à la fin du texte.
    end_line: u64,
    /// Ligne du mot-clé refusé, déjà lu.
    refused_keyword: Option<u64>,
}

/// Commandes d'une ligne de script.
#[derive(Debug)]
pub(super) struct ScriptLine {
    pub(super) script: Script,
    /// La ligne finit par un retour à la ligne, et non avec le texte.
    pub(super) is_terminated: bool,
}

impl<'t> Parser<'t> {
    pub(super) fn new(tokens: Tokens<'t>, end_line: u64) -> Self {
        Self {
            tokens,
            open_loops: 0,
            end_line,
            refused_keyword: None,
        }
    }

    /// Ligne du jeton courant, ou de la fin du texte. Après une erreur : celle que bash affiche.
    pub(super) fn line(&self) -> u64 {
        let current = self.tokens.first().map(|token| token.line);
        self.refused_keyword.or(current).unwrap_or(self.end_line)
    }

    /// Jetons qui restent à analyser.
    pub(super) fn tokens(&mut self) -> &mut Tokens<'t> {
        &mut self.tokens
    }

    pub(super) fn is_at_end(&self) -> bool {
        self.peek().is_none()
    }

    pub(super) fn skip_new_lines(&mut self) {
        while self.take_operator(Operator::NewLine) {}
    }

    /// Toutes les commandes qui restent.
    pub(super) fn script(&mut self) -> Result<Script, SyntaxError> {
        self.list(None)
    }

    /// Commandes jusqu'au prochain retour à la ligne (`a; b && c`, une boucle sur plusieurs lignes) : bash lit et
    /// exécute un script ainsi. Il doit rester un jeton, qui n'est pas un retour à la ligne.
    pub(super) fn script_line(&mut self) -> Result<ScriptLine, SyntaxError> {
        let mut items = Vec::new();
        let is_terminated = loop {
            self.and_or_list(&mut items)?;
            if self.take_operator(Operator::NewLine) {
                break true;
            }
            if self.is_at_end() {
                break false;
            }
            self.expect_operator(Operator::Semicolon)?;
            if self.take_operator(Operator::NewLine) {
                break true;
            }
            if self.is_at_end() {
                break false;
            }
        };
        Ok(ScriptLine {
            script: Script { items },
            is_terminated,
        })
    }

    /// Liste de commandes, jusqu'à la fin du texte ou devant le mot-clé `end`.
    fn list(&mut self, end: Option<&str>) -> Result<Script, SyntaxError> {
        let mut items = Vec::new();
        loop {
            self.skip_new_lines();
            if self.is_at_end() || end.is_some_and(|keyword| self.is_at_keyword(keyword)) {
                break;
            }
            self.and_or_list(&mut items)?;
            if self.is_at_end() {
                break;
            }
            if !self.take_operator(Operator::NewLine) {
                self.expect_operator(Operator::Semicolon)?;
            }
        }
        Ok(Script { items })
    }

    /// Tubes reliés par `&&` et `||`, ajoutés à `items`.
    fn and_or_list(&mut self, items: &mut Vec<ListItem>) -> Result<(), SyntaxError> {
        let mut connector = Connector::Sequence;
        loop {
            let pipeline = self.pipeline()?;
            items.push(ListItem {
                connector,
                pipeline,
            });
            connector = if self.take_operator(Operator::And) {
                Connector::And
            } else if self.take_operator(Operator::Or) {
                Connector::Or
            } else {
                return Ok(());
            };
            self.skip_new_lines();
        }
    }

    fn pipeline(&mut self) -> Result<Pipeline, SyntaxError> {
        let mut commands = vec![self.command()?];
        while self.take_operator(Operator::Pipe) {
            self.skip_new_lines();
            commands.push(self.command()?);
        }
        if self.is_at_operator(Operator::PipeWithErrors) {
            return Err(SyntaxError::UnsupportedOperator("|&".to_owned()));
        }
        Ok(Pipeline { commands })
    }

    fn command(&mut self) -> Result<Command, SyntaxError> {
        match self.peek() {
            Some(TokenKind::Operator(Operator::OpenParenthesis)) => Err(SyntaxError::Subshell),
            None | Some(TokenKind::Operator(_)) => Err(self.unexpected()),
            Some(TokenKind::Word(word)) => match word.bare_text() {
                Some("for") => self.for_loop().map(Command::For),
                Some("do" | "done") => Err(self.unexpected()),
                Some(keyword) if UNSUPPORTED_KEYWORDS.contains(&keyword) => {
                    let error = SyntaxError::UnsupportedKeyword(word.raw().to_owned());
                    self.refused_keyword = Some(self.line());
                    self.tokens.take();
                    Err(error)
                }
                _ => self.simple_command().map(Command::Simple),
            },
            Some(TokenKind::Redirect { .. }) => self.simple_command().map(Command::Simple),
        }
    }

    fn simple_command(&mut self) -> Result<SimpleCommand, SyntaxError> {
        let mut command = SimpleCommand {
            line: self.line(),
            assignments: Vec::new(),
            words: Vec::new(),
            redirects: Vec::new(),
        };
        loop {
            if let Some(redirect) = self.redirect()? {
                command.redirects.push(redirect);
            } else if let Some(word) = self.take_word() {
                if !command.words.is_empty() {
                    command.words.push(word);
                    continue;
                }
                match Assignment::from_word(word) {
                    Ok(assignment) => command.assignments.push(assignment),
                    Err(word) => command.words.push(word),
                }
            } else if self.is_at_operator(Operator::OpenParenthesis) {
                return Err(self.unexpected_parenthesis(&command));
            } else {
                return Ok(command);
            }
        }
    }

    /// `nom()` annonce une fonction ; ailleurs, une parenthèse n'a pas sa place dans une commande.
    fn unexpected_parenthesis(&self, command: &SimpleCommand) -> SyntaxError {
        let is_name_alone = command.words.len() == 1
            && command.assignments.is_empty()
            && command.redirects.is_empty();
        let next = self.tokens.second().map(|token| &token.kind);
        if is_name_alone && next == Some(&TokenKind::Operator(Operator::CloseParenthesis)) {
            SyntaxError::Function
        } else {
            self.unexpected()
        }
    }

    /// `for NOM [in MOTS]; do LISTE; done [redirections]`, à partir de `for`.
    fn for_loop(&mut self) -> Result<ForLoop, SyntaxError> {
        if self.open_loops >= MAX_LOOP_NESTING {
            return Err(SyntaxError::TooManyLoops(MAX_LOOP_NESTING));
        }
        let line = self.line();
        self.tokens.take();
        let name = self.loop_name()?;
        self.skip_new_lines();
        let items = self.loop_items()?;
        self.skip_new_lines();
        self.expect_keyword("do")?;
        self.open_loops += 1;
        let body = self.list(Some("done"))?;
        self.open_loops -= 1;
        if body.items.is_empty() && self.is_at_keyword("done") {
            return Err(SyntaxError::UnexpectedToken("done".to_owned()));
        }
        self.expect_keyword("done")?;
        let mut redirects = Vec::new();
        while let Some(redirect) = self.redirect()? {
            redirects.push(redirect);
        }
        if matches!(self.peek(), Some(TokenKind::Word(_)))
            || self.is_at_operator(Operator::OpenParenthesis)
        {
            return Err(self.unexpected());
        }
        Ok(ForLoop {
            line,
            name,
            items,
            body,
            redirects,
        })
    }

    fn loop_name(&mut self) -> Result<String, SyntaxError> {
        let Some(TokenKind::Word(word)) = self.peek() else {
            return Err(self.word_expected());
        };
        let name = word.literal_text().filter(|name| is_name(name));
        let name = name.ok_or_else(|| SyntaxError::InvalidIdentifier(word.raw().to_owned()))?;
        self.tokens.take();
        Ok(name)
    }

    /// `in MOTS;`, ou rien.
    fn loop_items(&mut self) -> Result<Option<Vec<Word>>, SyntaxError> {
        if !self.is_at_keyword("in") {
            self.take_operator(Operator::Semicolon);
            return Ok(None);
        }
        self.tokens.take();
        let items = std::iter::from_fn(|| self.take_word()).collect();
        if self.take_operator(Operator::Semicolon) || self.take_operator(Operator::NewLine) {
            Ok(Some(items))
        } else {
            Err(self.unexpected())
        }
    }

    fn redirect(&mut self) -> Result<Option<Redirect>, SyntaxError> {
        let Some(&TokenKind::Redirect {
            operator,
            descriptor,
        }) = self.peek()
        else {
            return Ok(None);
        };
        self.tokens.take();
        let target = self.take_word().ok_or_else(|| self.word_expected())?;
        let kind = redirect_kind(operator, descriptor)?;
        Ok(Some(Redirect { kind, target }))
    }

    fn peek(&self) -> Option<&TokenKind> {
        self.tokens.first().map(|token| &token.kind)
    }

    fn take_word(&mut self) -> Option<Word> {
        if !matches!(self.peek(), Some(TokenKind::Word(_))) {
            return None;
        }
        match self.tokens.take()?.kind {
            TokenKind::Word(word) => Some(word),
            _ => None,
        }
    }

    fn is_at_operator(&self, operator: Operator) -> bool {
        self.peek() == Some(&TokenKind::Operator(operator))
    }

    fn take_operator(&mut self, operator: Operator) -> bool {
        let is_next = self.is_at_operator(operator);
        if is_next {
            self.tokens.take();
        }
        is_next
    }

    fn expect_operator(&mut self, operator: Operator) -> Result<(), SyntaxError> {
        if self.take_operator(operator) {
            Ok(())
        } else if self.is_at_operator(Operator::Background) {
            Err(SyntaxError::Background)
        } else {
            Err(self.unexpected())
        }
    }

    fn is_at_keyword(&self, keyword: &str) -> bool {
        matches!(self.peek(), Some(TokenKind::Word(word)) if word.bare_text() == Some(keyword))
    }

    fn expect_keyword(&mut self, keyword: &str) -> Result<(), SyntaxError> {
        if !self.is_at_keyword(keyword) {
            return Err(self.unexpected());
        }
        self.tokens.take();
        Ok(())
    }

    /// Le jeton courant n'a pas sa place ici.
    fn unexpected(&self) -> SyntaxError {
        match self.peek() {
            Some(token) => SyntaxError::UnexpectedToken(token.to_string()),
            None => SyntaxError::UnexpectedEnd,
        }
    }

    /// Il manque un mot. Pour bash, le texte finit alors par un retour à la ligne, qui est le jeton fautif.
    fn word_expected(&self) -> SyntaxError {
        let current = self.peek().map(TokenKind::to_string);
        SyntaxError::UnexpectedToken(current.unwrap_or_else(|| "newline".to_owned()))
    }
}

/// `descriptor` : numéro écrit devant l'opérateur ; `&>` n'en a jamais.
fn redirect_kind(
    operator: RedirectOperator,
    descriptor: Option<u64>,
) -> Result<RedirectKind, SyntaxError> {
    let unsupported = |prefix: &str| {
        Err(SyntaxError::UnsupportedOperator(format!(
            "{prefix}{operator}"
        )))
    };
    let from = match descriptor {
        None | Some(0 | 1) => Descriptor::Output,
        Some(_) => Descriptor::Errors,
    };
    match (operator, descriptor) {
        (
            RedirectOperator::HereDocument
            | RedirectOperator::HereString
            | RedirectOperator::DuplicateInput
            | RedirectOperator::ReadWrite,
            _,
        ) => unsupported(""),
        (_, Some(3..)) => Err(SyntaxError::UnsupportedDescriptor),
        (RedirectOperator::Input, None | Some(0)) => Ok(RedirectKind::Input),
        (RedirectOperator::Input, Some(number)) => unsupported(&number.to_string()),
        (_, Some(0)) => unsupported("0"),
        (RedirectOperator::Output | RedirectOperator::Clobber, _) => Ok(RedirectKind::Output {
            from,
            appends: false,
        }),
        (RedirectOperator::Append, _) => Ok(RedirectKind::Output {
            from,
            appends: true,
        }),
        (RedirectOperator::Duplicate, _) => Ok(RedirectKind::Duplicate { from }),
        (RedirectOperator::OutputAndErrors, _) => {
            Ok(RedirectKind::OutputAndErrors { appends: false })
        }
        (RedirectOperator::AppendOutputAndErrors, _) => {
            Ok(RedirectKind::OutputAndErrors { appends: true })
        }
    }
}
