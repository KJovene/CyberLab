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
}

impl PatternText {
    pub(crate) fn push(&mut self, text: &str, is_protected: bool) {
        if text.is_empty() {
            return;
        }
        match self.runs.last_mut() {
            Some(last) if last.is_protected == is_protected => last.text.push_str(text),
            _ => self.runs.push(Run {
                text: text.to_owned(),
                is_protected,
            }),
        }
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.runs.is_empty()
    }

    pub(crate) fn text(&self) -> String {
        self.runs.iter().map(|run| run.text.as_str()).collect()
    }

    /// Chaque caractère, et s'il est protégé.
    pub(crate) fn characters(&self) -> impl Iterator<Item = (char, bool)> {
        self.runs.iter().flat_map(|run| {
            let characters = run.text.chars();
            characters.map(|character| (character, run.is_protected))
        })
    }

    pub(crate) fn has_wildcard(&self) -> bool {
        self.wildcards().next().is_some()
    }

    /// Jokers et leur position en octets dans `text()`.
    pub(super) fn wildcards(&self) -> impl Iterator<Item = (usize, char)> {
        let positions = self
            .characters()
            .scan(0, |next, (character, is_protected)| {
                let position = *next;
                *next += character.len_utf8();
                Some((position, character, is_protected))
            });
        positions
            .filter(|(_, character, is_protected)| !is_protected && is_wildcard(*character))
            .map(|(position, character, _)| (position, character))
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
                    component.push(part, run.is_protected);
                }
            }
        }
        components
    }
}

fn is_wildcard(character: char) -> bool {
    matches!(character, '*' | '?' | '[')
}
