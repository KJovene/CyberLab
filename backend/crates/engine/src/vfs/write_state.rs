use super::Vfs;
use super::node::NodeContent;

/// Repère pris sur un fichier : comparé à son état suivant, il dit ce qui y a été écrit entre-temps.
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
        let node = self.nodes.get(self.find_as_root(path).ok()?);
        let NodeContent::File(file) = node.content() else {
            return None;
        };
        Some(WriteState {
            ino: node.ino(),
            rewrites: file.rewrites(),
            length: file.text().len(),
        })
    }

    /// Ce qui a été écrit dans un fichier depuis l'état `before` : tout son contenu s'il a été créé ou réécrit, sinon
    /// ce qui a été ajouté à la fin. `None` si ce n'est pas un fichier ordinaire.
    pub fn written_since(&self, path: &str, before: Option<WriteState>) -> Option<&str> {
        let node = self.nodes.get(self.find_as_root(path).ok()?);
        let NodeContent::File(file) = node.content() else {
            return None;
        };
        match before {
            // Le fichier n'a pu que grandir.
            Some(before) if before.ino == node.ino() && before.rewrites == file.rewrites() => {
                file.text().get(before.length..)
            }
            _ => Some(file.text()),
        }
    }
}
