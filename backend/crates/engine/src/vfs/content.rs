use std::collections::BTreeMap;

use super::arena::NodeId;

/// Contenu d'un fichier. Il garde son nombre de caractères : un ajout ne recompte pas tout le texte.
#[derive(Debug, Clone, Default)]
pub(super) struct FileContent {
    text: String,
    characters: u64,
    rewrites: u64,
}

impl FileContent {
    pub(super) fn new(text: &str) -> Self {
        Self {
            text: text.to_owned(),
            characters: character_count(text),
            rewrites: 0,
        }
    }

    pub(super) fn text(&self) -> &str {
        &self.text
    }

    pub(super) fn characters(&self) -> u64 {
        self.characters
    }

    /// Nombre de réécritures complètes depuis la création du fichier, sans les ajouts.
    pub(super) fn rewrites(&self) -> u64 {
        self.rewrites
    }

    pub(super) fn append(&mut self, addition: &Self) {
        self.text.push_str(&addition.text);
        self.characters += addition.characters;
    }

    pub(super) fn replace(&mut self, content: Self) {
        *self = Self {
            rewrites: self.rewrites + 1,
            ..content
        };
    }
}

/// Contenu d'un dossier. Il garde son nombre de sous-dossiers, d'où vient son nombre de liens.
#[derive(Debug, Clone, Default)]
pub(super) struct Directory {
    children: BTreeMap<String, NodeId>,
    subdirectories: u64,
}

impl Directory {
    /// Noms et nœuds, triés par nom.
    pub(super) fn children(&self) -> &BTreeMap<String, NodeId> {
        &self.children
    }

    pub(super) fn subdirectories(&self) -> u64 {
        self.subdirectories
    }

    pub(super) fn insert(&mut self, name: String, child: NodeId, is_directory: bool) {
        self.children.insert(name, child);
        self.subdirectories += u64::from(is_directory);
    }

    pub(super) fn remove(&mut self, name: &str, is_directory: bool) {
        self.children.remove(name);
        self.subdirectories -= u64::from(is_directory);
    }
}

pub(super) fn character_count(text: &str) -> u64 {
    text.chars().count() as u64
}
