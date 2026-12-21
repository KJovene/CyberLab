//! Résolution d'un chemin, composant par composant, comme le noyau.

use super::arena::{NodeArena, NodeId};
use super::node::NodeContent;
use super::path::{check_name_length, check_path_length, components};
use super::{Credentials, Vfs, VfsError};

/// Liens symboliques suivis au plus pour un chemin (comme Linux).
const MAX_FOLLOWED_LINKS: u32 = 40;

/// Que faire si le chemin finit par un lien symbolique.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum FinalLink {
    Follow,
    Keep,
}

/// Endroit désigné par un chemin.
pub(super) struct Location {
    /// Dossier réel qui contient le nœud.
    pub(super) parent: NodeId,
    pub(super) name: String,
    /// `None` si le nœud n'existe pas encore : on peut le créer là.
    pub(super) node: Option<NodeId>,
}

impl Vfs {
    /// Suit `path` depuis la racine. Seul le dernier composant peut manquer ; chaque dossier traversé
    /// demande le droit `x`.
    pub(super) fn locate(
        &self,
        path: &str,
        who: &Credentials,
        final_link: FinalLink,
    ) -> Result<Location, VfsError> {
        check_path_length(path)?;
        let nodes = self.nodes();
        // Composants restants, le prochain en fin de liste.
        let mut pending: Vec<&str> = components(path).rev().collect();
        // Dossiers traversés, pour les `..` de la cible d'un lien.
        let mut ancestors = Vec::new();
        let mut directory = NodeArena::ROOT;
        let mut location = Location::directory(directory);
        let mut followed = 0;

        while let Some(name) = pending.pop() {
            let current = nodes.get(directory);
            if !current.permissions().traversable_by(who) {
                return Err(VfsError::PermissionDenied);
            }
            if name == "." || name == ".." {
                if name == ".." {
                    directory = ancestors.pop().unwrap_or(NodeArena::ROOT);
                }
                location = Location::directory(directory);
                continue;
            }
            check_name_length(name)?;

            let is_last = pending.is_empty();
            let child = current.children().and_then(|names| names.get(name));
            let Some(&child) = child else {
                if is_last {
                    return Ok(Location::new(directory, name, None));
                }
                return Err(VfsError::NotFound);
            };
            match nodes.get(child).content() {
                NodeContent::Symlink(target) if !is_last || final_link == FinalLink::Follow => {
                    followed += 1;
                    if followed > MAX_FOLLOWED_LINKS {
                        return Err(VfsError::TooManyLinks);
                    }
                    if target.starts_with('/') {
                        ancestors.clear();
                        directory = NodeArena::ROOT;
                    }
                    location = Location::directory(directory);
                    pending.extend(components(target).rev());
                }
                NodeContent::Directory(_) => {
                    location = Location::new(directory, name, Some(child));
                    ancestors.push(directory);
                    directory = child;
                }
                _ if is_last => location = Location::new(directory, name, Some(child)),
                _ => return Err(VfsError::NotADirectory),
            }
        }
        Ok(location)
    }

    /// Nœud existant désigné par `path`.
    pub(super) fn find(
        &self,
        path: &str,
        who: &Credentials,
        final_link: FinalLink,
    ) -> Result<NodeId, VfsError> {
        self.locate(path, who, final_link)?
            .node
            .ok_or(VfsError::NotFound)
    }
}

impl Location {
    fn new(parent: NodeId, name: &str, node: Option<NodeId>) -> Self {
        Self {
            parent,
            name: name.to_owned(),
            node,
        }
    }

    /// Dossier atteint sans passer par son nom (`/`, `.` ou `..`).
    fn directory(id: NodeId) -> Self {
        Self::new(id, "", Some(id))
    }
}
