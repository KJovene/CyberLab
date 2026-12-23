use crate::limits::cost;
use crate::shell::shared_text::is_wildcard;

/// Travail de séparer un étage d'un chemin, de lire un ensemble (`[…]`) et une classe (`[:alpha:]`), en plus de leurs
/// caractères : voir [`PatternText::cost_of_compiling`].
const STAGE_COST: u64 = 3;
const BRACKET_COST: u64 = 3;
const CLASS_COST: u64 = 9;

/// Texte dont certaines parties sont protégées (guillemets, `\`) : `*`, `?` et `[` n'y sont jokers qu'ailleurs.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct PatternText {
    runs: Vec<Run>,
}

/// Partie d'un seul tenant, protégée ou non.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Run {
    text: String,
    is_protected: bool,
    /// Il contient un joker qui n'est pas protégé.
    has_wildcard: bool,
}

/// Ce qu'on sait d'un texte ajouté.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Nature {
    /// Entre guillemets, ou après `\`.
    Protected,
    /// Il peut contenir des jokers.
    Open,
    /// Il contient un joker, déjà trouvé.
    Wild,
    /// Ni protégé, ni joker : il n'est pas parcouru pour en chercher.
    Plain,
}

impl PatternText {
    pub(crate) fn push(&mut self, text: &str, nature: Nature) {
        let is_protected = nature == Nature::Protected;
        let has_wildcard = match nature {
            Nature::Open => text.bytes().any(is_wildcard),
            Nature::Wild => true,
            Nature::Protected | Nature::Plain => false,
        };
        if text.is_empty() {
            return;
        }
        match self.runs.last_mut() {
            Some(last) if last.is_protected == is_protected => {
                last.text.push_str(text);
                last.has_wildcard |= has_wildcard;
            }
            _ => self.runs.push(Run {
                text: text.to_owned(),
                is_protected,
                has_wildcard,
            }),
        }
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.runs.is_empty()
    }

    pub(crate) fn text(&self) -> String {
        self.runs.iter().map(|run| run.text.as_str()).collect()
    }

    /// Le texte, sans recopie s'il est d'un seul tenant.
    pub(crate) fn into_text(mut self) -> String {
        if self.runs.len() == 1 {
            return self.runs.pop().map(|run| run.text).unwrap_or_default();
        }
        self.text()
    }

    /// Chaque caractère, et s'il est protégé.
    pub(crate) fn characters(&self) -> impl Iterator<Item = (char, bool)> {
        self.runs.iter().flat_map(|run| {
            let characters = run.text.chars().inspect(|_| scans::count());
            characters.map(|character| (character, run.is_protected))
        })
    }

    /// Premier caractère, et s'il est protégé.
    pub(crate) fn first(&self) -> Option<(char, bool)> {
        let run = self.runs.first()?;
        Some((run.text.chars().next()?, run.is_protected))
    }

    /// Taille en octets.
    pub(crate) fn size(&self) -> usize {
        self.runs.iter().map(|run| run.text.len()).sum()
    }

    /// Travail d'en faire un motif, en caractères : chacun est relu, et une partie du chemin ou un ensemble coûte plus.
    pub(super) fn cost_of_compiling(&self) -> u64 {
        let cost_of_text = |text: &str| {
            let brackets = cost::count(text, b'[');
            let classes = if brackets > 0 {
                text.matches("[:").count() as u64
            } else {
                0
            };
            // Des `*` de suite n'en font qu'une.
            let characters = 5 * text.chars().count() as u64 - 3 * cost::count(text, b'*');
            characters / 4
                + cost::count(text, b'/') * STAGE_COST
                + brackets * BRACKET_COST
                + classes * CLASS_COST
        };
        self.runs.iter().map(|run| cost_of_text(&run.text)).sum()
    }

    /// Vrai s'il a plus de `length` caractères. Un texte n'est parcouru que si sa taille en octets ne suffit pas à
    /// répondre.
    pub(crate) fn is_longer_than(&self, length: usize) -> bool {
        if self.size() <= length {
            return false;
        }
        let mut left = length;
        for run in &self.runs {
            let characters = run.text.chars().take(left + 1).count();
            if characters > left {
                return true;
            }
            left -= characters;
        }
        false
    }

    /// Un joker hors des parties protégées.
    pub(crate) fn has_wildcard(&self) -> bool {
        self.runs.iter().any(|run| run.has_wildcard)
    }

    /// Jokers et leur position en octets dans `text()`.
    pub(super) fn wildcards(&self) -> impl Iterator<Item = (usize, char)> {
        let starts = self.runs.iter().scan(0, |next, run| {
            let start = *next;
            *next += run.text.len();
            Some((start, run))
        });
        let open = starts.filter(|(_, run)| run.has_wildcard);
        open.flat_map(|(start, run)| {
            let found = run.text.match_indices(['*', '?', '[']);
            found.map(move |(position, found)| {
                (start + position, found.chars().next().unwrap_or('*'))
            })
        })
    }

    /// Les étages d'un chemin, séparés par `/`, protégé ou non : `a/*.txt` en donne deux.
    pub(crate) fn path_components(&self) -> Vec<Self> {
        let mut components = vec![Self::default()];
        for run in &self.runs {
            for (index, part) in run.text.split('/').enumerate() {
                if index > 0 {
                    components.push(Self::default());
                }
                if let Some(component) = components.last_mut() {
                    let nature = if run.is_protected {
                        Nature::Protected
                    } else {
                        Nature::Open
                    };
                    component.push(part, nature);
                }
            }
        }
        components
    }
}

/// Caractères parcourus un à un par `characters`, compté seulement dans les tests : ils vérifient qu'un texte protégé
/// n'est jamais parcouru ainsi.
#[cfg(test)]
pub(crate) mod scans {
    use std::cell::Cell;

    thread_local! {
        static SCANNED: Cell<u64> = const { Cell::new(0) };
    }

    pub(crate) fn count() {
        SCANNED.with(|scanned| scanned.set(scanned.get() + 1));
    }

    /// Caractères parcourus depuis le début du fil.
    pub(crate) fn total() -> u64 {
        SCANNED.with(Cell::get)
    }
}

#[cfg(not(test))]
mod scans {
    pub(super) fn count() {}
}
