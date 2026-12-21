//! Parcours d'un nœud et de tout ce qu'il contient.

use std::ops::ControlFlow;

use super::arena::{NodeArena, NodeId};
use super::{NodeInfo, Vfs, VfsError};

/// Nœud rencontré par [`Vfs::visit_tree`]. Rien n'est calculé d'avance : un chemin peut faire 4 095 octets, et un
/// disque contenir dix mille nœuds.
pub struct TreeEntry<'a> {
    nodes: &'a NodeArena,
    id: NodeId,
    depth: u64,
}

impl TreeEntry<'_> {
    /// Nom dans son dossier ; vide pour la racine du disque.
    pub fn name(&self) -> &str {
        self.nodes.get(self.id).name()
    }

    /// 0 pour le nœud d'où part le parcours, 1 pour ce qu'il contient directement.
    pub fn depth(&self) -> u64 {
        self.depth
    }

    pub fn info(&self) -> NodeInfo {
        self.nodes.get(self.id).info()
    }

    /// Chemin sans lien symbolique, reconstruit à chaque appel.
    pub fn real_path(&self) -> String {
        self.nodes.path_of(self.id)
    }
}

impl Vfs {
    /// Montre à `visit` un nœud et tout ce qu'il contient : un dossier avant son contenu, noms triés, liens non
    /// suivis, sans contrôle de droits. `visit` peut arrêter le parcours, par exemple quand le travail d'une ligne
    /// est épuisé.
    pub fn visit_tree<B>(
        &self,
        path: &str,
        mut visit: impl FnMut(&TreeEntry<'_>) -> ControlFlow<B>,
    ) -> Result<ControlFlow<B>, VfsError> {
        let mut pending = vec![(self.find_as_root(path)?, 0)];
        while let Some((id, depth)) = pending.pop() {
            let entry = TreeEntry {
                nodes: &self.nodes,
                id,
                depth,
            };
            if let ControlFlow::Break(stop) = visit(&entry) {
                return Ok(ControlFlow::Break(stop));
            }
            let children = self.nodes.get(id).children().into_iter().flatten();
            pending.extend(children.rev().map(|(_, child)| (*child, depth + 1)));
        }
        Ok(ControlFlow::Continue(()))
    }
}
