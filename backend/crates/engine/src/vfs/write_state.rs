use super::node::{Node, NodeContent};
use super::{Credentials, FinalLink, Vfs};

/// Repère pris sur un fichier : comparé à son état suivant, il dit ce qui y a été écrit entre-temps. Deux états égaux
/// désignent le même contenu : un numéro d'inode ne ressert jamais, et un fichier qui n'est pas réécrit ne peut que
/// grandir.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WriteState {
    ino: u64,
    rewrites: u64,
    /// Longueur du texte, en octets.
    length: usize,
}

/// Ce que le système lit à un chemin, liens suivis.
pub(crate) struct OpenedText<'a> {
    /// `None` sans fichier ordinaire : le texte est alors vide.
    pub(crate) state: Option<WriteState>,
    pub(crate) text: &'a str,
    /// Vrai aussi pour `/dev/null`.
    pub(crate) is_file: bool,
}

impl Vfs {
    /// État d'écriture d'un fichier ordinaire, sans contrôle de droits ni lien final suivi ; `None` pour tout autre
    /// nœud.
    pub fn write_state(&self, path: &str) -> Option<WriteState> {
        self.state_and_text(path, FinalLink::Keep)
            .map(|(state, _)| state)
    }

    /// Ce qui a été écrit dans un fichier depuis l'état `before` : tout son contenu s'il a été créé ou réécrit, sinon
    /// ce qui a été ajouté à la fin. `None` si ce n'est pas un fichier ordinaire.
    pub fn written_since(&self, path: &str, before: Option<WriteState>) -> Option<&str> {
        let (state, text) = self.state_and_text(path, FinalLink::Keep)?;
        match before {
            Some(before) if before.ino == state.ino && before.rewrites == state.rewrites => {
                text.get(before.length..)
            }
            _ => Some(text),
        }
    }

    /// Lit un fichier comme le système, en parcourant son chemin une seule fois.
    pub(crate) fn open_text(&self, path: &str) -> OpenedText<'_> {
        let found = self.find(path, Credentials::shared_root(), FinalLink::Follow);
        let node = found.ok().map(|id| self.nodes.get(id));
        let is_null = node.is_some_and(|node| matches!(node.content(), NodeContent::NullDevice));
        let (state, text) = node.and_then(Node::written).unzip();
        OpenedText {
            state,
            text: text.unwrap_or_default(),
            is_file: is_null || state.is_some(),
        }
    }

    /// État et contenu d'un fichier ordinaire, trouvés en parcourant son chemin une seule fois.
    pub(crate) fn state_and_text(
        &self,
        path: &str,
        final_link: FinalLink,
    ) -> Option<(WriteState, &str)> {
        let id = self.find(path, Credentials::shared_root(), final_link);
        self.nodes.get(id.ok()?).written()
    }
}

impl Node {
    /// État et contenu d'un fichier ordinaire.
    fn written(&self) -> Option<(WriteState, &str)> {
        let NodeContent::File(file) = self.content() else {
            return None;
        };
        let state = WriteState {
            ino: self.ino(),
            rewrites: file.rewrites(),
            length: file.text().len(),
        };
        Some((state, file.text()))
    }
}
