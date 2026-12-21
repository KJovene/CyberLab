use super::ast::Script;
use super::error::SyntaxError;
use super::lexer::Lexed;
use super::parser::Parser;

/// Caractères d'une ligne de script : ni l'analyse ni le développement ne reçoivent de texte démesuré.
const MAX_LINE_LENGTH: usize = 4096;

/// Lit un script comme bash : une ligne, ou une boucle écrite sur plusieurs, est analysée puis exécutée avant la
/// suivante. Une erreur n'arrête donc le script qu'à sa ligne ; plus rien n'est lu ensuite.
#[derive(Debug)]
pub(crate) struct ScriptReader {
    text: String,
    parser: Parser,
    /// Erreur qui attend après les jetons lus : guillemet jamais fermé, ligne trop longue.
    pending: Option<ScriptError>,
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

impl ScriptReader {
    pub(crate) fn new(text: String) -> Self {
        let long_line = first_long_line(&text);
        // Le texte qui précède une ligne trop longue peut sembler inachevé : c'est la longueur qui est signalée.
        let kept = long_line.map_or(text.len(), |(_, start)| start);
        let lexed = Lexed::read(&text[..kept]);
        let too_long = long_line.map(|(line, _)| (SyntaxError::LineTooLong(MAX_LINE_LENGTH), line));
        let failure = too_long.or(lexed.failure);
        let last_line = text.matches('\n').fold(1, |line, _| line + 1);
        Self {
            text,
            parser: Parser::new(lexed.tokens, last_line),
            pending: failure.map(|(error, line)| ScriptError::new(error, line)),
            has_failed: false,
        }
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

impl Iterator for ScriptReader {
    type Item = Result<Script, ScriptError>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.has_failed {
            return None;
        }
        self.parser.skip_new_lines();
        let line = (!self.parser.is_at_end()).then(|| self.parser.script_line());
        let error = match line {
            Some(Ok(line)) if line.is_terminated || self.pending.is_none() => {
                return Some(Ok(line.script));
            }
            Some(Err(error)) if self.pending.is_none() || !self.parser.is_at_end() => {
                self.locate(error)
            }
            // Fin du texte, ou ligne coupée par ce qui n'a pas pu être lu : elle n'est pas exécutée.
            _ => self.pending.take()?,
        };
        self.has_failed = true;
        Some(Err(error))
    }
}

/// Première ligne trop longue : son numéro et sa position dans le texte.
fn first_long_line(text: &str) -> Option<(u64, usize)> {
    let mut start = 0;
    for (number, line) in (1..).zip(text.split('\n')) {
        if line.chars().nth(MAX_LINE_LENGTH).is_some() {
            return Some((number, start));
        }
        start += line.len() + 1;
    }
    None
}
