use crate::shell::session::Environment;
use crate::shell::syntax::{Command, Expansion, QuotedPart, Segment, SimpleCommand};
use crate::text::cut;

/// Caractères gardés du texte d'une commande.
const MAX_TEXT_LENGTH: u64 = 4_096;

/// Commande d'un tube et ses voisines, qui tournent en même temps : `ps` les montre toutes.
#[derive(Debug, Clone, Copy)]
pub(crate) struct PipeElement<'p> {
    commands: &'p [Command],
    index: usize,
}

impl<'p> PipeElement<'p> {
    pub(super) fn new(commands: &'p [Command], index: usize) -> Self {
        Self { commands, index }
    }

    /// Texte de chaque commande du tube, dans l'ordre ; `None` pour celle-ci.
    pub(crate) fn siblings(
        self,
        environment: &Environment,
    ) -> impl Iterator<Item = Option<String>> {
        let commands = self.commands.iter().enumerate();
        commands.map(move |(index, command)| {
            (index != self.index).then(|| match command {
                Command::Simple(command) => text_of(command, environment),
                Command::For(_) => "bash".to_owned(),
            })
        })
    }

    /// Nombre de commandes du tube.
    pub(crate) fn count(self) -> usize {
        self.commands.len()
    }
}

/// Mots d'une commande sans leurs guillemets. Elle n'a pas encore commencé : une variable simple a sa valeur du moment,
/// et ce qu'il faudrait calculer (`$(…)`, `${…}`) manque.
fn text_of(command: &SimpleCommand, environment: &Environment) -> String {
    let mut text = LimitedText::default();
    let value = |expansion: &Expansion| match expansion {
        Expansion::Variable(name) => environment.get(name).map_or("", |value| value.as_str()),
        _ => "",
    };
    for (index, word) in command.words.iter().enumerate() {
        if text.left == 0 {
            break;
        }
        if index > 0 {
            text.push(" ");
        }
        for segment in word.segments() {
            match segment {
                Segment::Literal(literal) | Segment::Protected(literal) => text.push(literal),
                Segment::Expansion(expansion) => text.push(value(expansion)),
                Segment::DoubleQuoted(parts) => {
                    for part in parts {
                        text.push(match part {
                            QuotedPart::Literal(literal) => literal,
                            QuotedPart::Expansion(expansion) => value(expansion),
                        });
                    }
                }
            }
        }
    }
    text.text
}

/// Texte coupé à [`MAX_TEXT_LENGTH`].
struct LimitedText {
    text: String,
    /// Caractères qui tiennent encore.
    left: u64,
}

impl Default for LimitedText {
    fn default() -> Self {
        Self {
            text: String::new(),
            left: MAX_TEXT_LENGTH,
        }
    }
}

impl LimitedText {
    fn push(&mut self, text: &str) {
        match cut(text, self.left) {
            Some(kept) => {
                self.text.push_str(kept);
                self.left = 0;
            }
            None => {
                self.text.push_str(text);
                self.left -= text.chars().count() as u64;
            }
        }
    }
}
