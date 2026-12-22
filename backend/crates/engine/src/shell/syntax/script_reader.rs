use super::ast::Script;
use super::error::SyntaxError;
use super::parser::Parser;
use super::tokens::Tokens;

/// Caractères d'une ligne de script : ni l'analyse ni le développement ne reçoivent de texte démesuré.
const MAX_LINE_LENGTH: usize = 4096;

/// Lit un script comme bash : une ligne, ou une boucle écrite sur plusieurs, est analysée puis exécutée avant la
/// suivante. Une erreur n'arrête donc le script qu'à sa ligne ; plus rien n'est lu ensuite.
#[derive(Debug)]
pub(crate) struct ScriptReader<'t> {
    text: &'t str,
    parser: Parser<'t>,
    /// Première ligne trop longue : rien n'est lu à partir d'elle.
    long_line: Option<u64>,
    has_failed: bool,
}

/// Erreur de syntaxe d'un script.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ScriptError {
    pub(crate) error: SyntaxError,
    /// Ligne du script, à partir de 1.
    pub(crate) line: u64,
    /// Texte de cette ligne, quand bash l'affiche sous son message.
    pub(crate) near: Option<String>,
}

impl ScriptError {
    fn new(error: SyntaxError, line: u64) -> Self {
        Self {
            error,
            line,
            near: None,
        }
    }
}

impl<'t> ScriptReader<'t> {
    pub(crate) fn new(text: &'t str) -> Self {
        let long_line = first_long_line(text);
        let kept = long_line.map_or(text.len(), |(_, start)| start);
        let last_line = text.matches('\n').fold(1, |line, _| line + 1);
        Self {
            text,
            parser: Parser::new(Tokens::new(&text[..kept]), last_line),
            long_line: long_line.map(|(line, _)| line),
            has_failed: false,
        }
    }

    /// Travail de lecture depuis le dernier appel : il suit le texte et les jetons lus.
    pub(crate) fn take_work(&mut self) -> u64 {
        self.parser.tokens().take_work()
    }

    /// Ce qui a arrêté la lecture après le dernier jeton : guillemet jamais fermé, ligne trop longue. Le texte qui
    /// précède une ligne trop longue peut sembler inachevé : c'est la longueur qui est signalée.
    fn failure(&mut self) -> Option<ScriptError> {
        if let Some(line) = self.long_line {
            let error = SyntaxError::LineTooLong(MAX_LINE_LENGTH);
            return Some(ScriptError::new(error, line));
        }
        let (error, line) = self.parser.tokens().failure()?;
        Some(ScriptError::new(error.clone(), *line))
    }

    /// Erreur à la position courante.
    fn locate(&self, error: SyntaxError) -> ScriptError {
        let shows_line = matches!(error, SyntaxError::UnexpectedToken(_));
        let mut located = ScriptError::new(error, self.parser.line());
        if shows_line {
            let mut lines = (1..).zip(self.text.split('\n'));
            let faulty = lines.find(|(number, _)| *number == located.line);
            located.near = faulty.map(|(_, line)| line.to_owned());
        }
        located
    }
}

impl Iterator for ScriptReader<'_> {
    type Item = Result<Script, ScriptError>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.has_failed {
            return None;
        }
        self.parser.skip_new_lines();
        let line = (!self.parser.is_at_end()).then(|| self.parser.script_line());
        // Une fois les jetons épuisés, ce qui a arrêté leur lecture l'emporte : une ligne coupée n'est pas exécutée.
        let is_at_end = self.parser.is_at_end();
        let failure = is_at_end.then(|| self.failure()).flatten();
        let error = match line {
            Some(Ok(line)) if line.is_terminated || failure.is_none() => {
                return Some(Ok(line.script));
            }
            Some(Err(error)) if failure.is_none() => self.locate(error),
            _ => failure?,
        };
        self.has_failed = true;
        Some(Err(error))
    }
}

/// Première ligne trop longue : son numéro et sa position dans le texte.
fn first_long_line(text: &str) -> Option<(u64, usize)> {
    let mut start = 0;
    for (number, line) in (1..).zip(text.split('\n')) {
        // Une ligne courte n'a pas à être parcourue.
        if line.len() > MAX_LINE_LENGTH && line.chars().nth(MAX_LINE_LENGTH).is_some() {
            return Some((number, start));
        }
        start += line.len() + 1;
    }
    None
}
