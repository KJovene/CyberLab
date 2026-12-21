use super::node::NodeContent;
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

    /// État et contenu d'un fichier ordinaire, trouvés en parcourant son chemin une seule fois.
    pub(crate) fn state_and_text(
        &self,
        path: &str,
        final_link: FinalLink,
    ) -> Option<(WriteState, &str)> {
        let id = self.find(path, Credentials::shared_root(), final_link);
        let node = self.nodes.get(id.ok()?);
        let NodeContent::File(file) = node.content() else {
            return None;
        };
        let state = WriteState {
            ino: node.ino(),
            rewrites: file.rewrites(),
            length: file.text().len(),
        };
        Some((state, file.text()))
    }
}
