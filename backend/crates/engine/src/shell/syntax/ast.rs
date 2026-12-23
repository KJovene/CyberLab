//! Arbre d'une ligne ou d'un script. Les mots gardent leurs guillemets et leurs `$…` : le développement doit
//! savoir ce qui était protégé.

/// Suite de commandes, dans l'ordre d'exécution.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Script {
    pub(crate) items: Vec<ListItem>,
}

impl Script {
    /// La commande d'un script qui n'est que cela : ni liste, ni tube, ni boucle, ni redirection, ni affectation.
    pub(crate) fn lone_command(&self) -> Option<&SimpleCommand> {
        let [item] = self.items.as_slice() else {
            return None;
        };
        match item.pipeline.commands.as_slice() {
            [Command::Simple(command)]
                if command.assignments.is_empty() && command.redirects.is_empty() =>
            {
                Some(command)
            }
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ListItem {
    pub(crate) connector: Connector,
    pub(crate) pipeline: Pipeline,
}

/// Ce qui relie un tube au précédent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Connector {
    /// `;`, un retour à la ligne, ou rien devant le premier.
    Sequence,
    /// `&&`
    And,
    /// `||`
    Or,
}

/// Commandes reliées par `|`, une au moins.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Pipeline {
    pub(crate) commands: Vec<Command>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Command {
    Simple(SimpleCommand),
    For(ForLoop),
}

/// Affectations, mots et redirections, dont l'un au moins n'est pas vide.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SimpleCommand {
    /// Ligne du script où commence la commande, à partir de 1.
    pub(crate) line: u64,
    pub(crate) assignments: Vec<Assignment>,
    pub(crate) words: Vec<Word>,
    pub(crate) redirects: Vec<Redirect>,
}

/// `for NOM in MOTS; do LISTE; done`
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ForLoop {
    /// Ligne du script où commence la boucle, à partir de 1.
    pub(crate) line: u64,
    pub(crate) name: String,
    /// Absents sans `in` : la boucle parcourt alors `"$@"`.
    pub(crate) items: Option<Vec<Word>>,
    pub(crate) body: Script,
    pub(crate) redirects: Vec<Redirect>,
}

/// `NOM=valeur` ou `NOM+=valeur` devant une commande.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Assignment {
    pub(crate) name: String,
    /// `+=` : la valeur s'ajoute à celle qui existe.
    pub(crate) appends: bool,
    pub(crate) value: Vec<Segment>,
}

impl Assignment {
    /// Affectation écrite par `word` ; le mot lui-même si ce n'en est pas une.
    pub(super) fn from_word(mut word: Word) -> Result<Self, Word> {
        let Some(Segment::Literal(text)) = word.segments.first() else {
            return Err(word);
        };
        let Some((target, start)) = text.split_once('=') else {
            return Err(word);
        };
        let (name, appends) = match target.strip_suffix('+') {
            Some(name) => (name, true),
            None => (target, false),
        };
        if !is_name(name) {
            return Err(word);
        }
        let name = name.to_owned();
        if start.is_empty() {
            word.segments.remove(0);
        } else {
            word.segments[0] = Segment::Literal(start.to_owned());
        }
        Ok(Self {
            name,
            appends,
            value: word.segments,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Redirect {
    pub(crate) kind: RedirectKind,
    pub(crate) target: Word,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RedirectKind {
    /// `<`
    Input,
    /// `>`, `2>`, `>>`
    Output { from: Descriptor, appends: bool },
    /// `&>`, `&>>` : sortie et erreurs ensemble.
    OutputAndErrors { appends: bool },
    /// `2>&1`, `>&2`
    Duplicate { from: Descriptor },
}

/// Sortie d'une commande qui peut être redirigée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Descriptor {
    /// 1
    Output,
    /// 2
    Errors,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Word {
    raw: String,
    segments: Vec<Segment>,
}

impl Word {
    pub(super) fn new(raw: &str, segments: Vec<Segment>) -> Self {
        Self {
            raw: raw.to_owned(),
            segments,
        }
    }

    /// Tel qu'écrit, guillemets compris.
    pub(crate) fn raw(&self) -> &str {
        &self.raw
    }

    pub(crate) fn segments(&self) -> &[Segment] {
        &self.segments
    }

    /// Morceaux du mot, ceux des guillemets doubles compris.
    pub(super) fn piece_count(&self) -> u64 {
        let count = |segment: &Segment| match segment {
            Segment::DoubleQuoted(parts) => 1 + parts.len() as u64,
            Segment::Literal(_) | Segment::Protected(_) | Segment::Expansion(_) => 1,
        };
        self.segments.iter().map(count).sum()
    }

    /// Texte sans ses guillemets, ou `None` s'il dépend d'un développement `$…`.
    pub(crate) fn literal_text(&self) -> Option<String> {
        let mut text = String::new();
        for segment in &self.segments {
            match segment {
                Segment::Literal(part) | Segment::Protected(part) => text.push_str(part),
                Segment::DoubleQuoted(parts) => {
                    for part in parts {
                        match part {
                            QuotedPart::Literal(part) => text.push_str(part),
                            QuotedPart::Expansion(_) => return None,
                        }
                    }
                }
                Segment::Expansion(_) => return None,
            }
        }
        Some(text)
    }

    /// Texte d'un mot sans guillemets ni développement : le seul qui peut être un mot-clé ou un numéro de
    /// descripteur.
    pub(super) fn bare_text(&self) -> Option<&str> {
        match self.segments.as_slice() {
            [Segment::Literal(text)] => Some(text),
            _ => None,
        }
    }
}

/// Morceau d'un mot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Segment {
    /// Hors guillemets : tilde, accolades, découpage et motifs s'y appliquent.
    Literal(String),
    /// `\x`, `'…'`, `$'…'` : jamais développé.
    Protected(String),
    /// `"…"`
    DoubleQuoted(Vec<QuotedPart>),
    Expansion(Expansion),
}

/// Morceau d'un texte entre guillemets doubles.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum QuotedPart {
    Literal(String),
    Expansion(Expansion),
}

/// Ce que le shell remplace par une valeur. Le contenu n'est analysé qu'au moment de le développer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Expansion {
    /// `$X`, `$1`, `$?` : le nom.
    Variable(String),
    /// `${…}` : tout ce qui est entre les accolades.
    Parameter(String),
    /// `$(…)` ou `` `…` `` : la commande à lancer.
    Command(String),
    /// `$((…))` : l'expression.
    Arithmetic(String),
}

/// Nom de variable valide : `NOM`, `_x1`.
pub(crate) fn is_name(text: &str) -> bool {
    text.starts_with(is_name_start) && name_length(text) == text.len()
}

/// Longueur en octets des lettres, chiffres et `_` qui commencent `text`.
pub(crate) fn name_length(text: &str) -> usize {
    // `is_ascii_alphanumeric` resterait un appel pour chaque octet dans le module WebAssembly : un tiers plus long.
    let is_part = |byte: u8| matches!(byte, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_');
    let end = text.bytes().position(|byte| !is_part(byte));
    end.unwrap_or(text.len())
}

pub(crate) fn is_name_start(character: char) -> bool {
    character.is_ascii_alphabetic() || character == '_'
}

pub(crate) fn is_name_character(character: char) -> bool {
    character.is_ascii_alphanumeric() || character == '_'
}
