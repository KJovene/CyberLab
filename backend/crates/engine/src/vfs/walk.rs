//! Résolution d'un chemin, composant par composant, comme le noyau.

use super::arena::{NodeArena, NodeId};
use super::node::NodeContent;
use super::path::{check_name_length, check_path_length, components};
use super::{Credentials, Vfs, VfsError};

/// Liens symboliques suivis au plus pour un chemin (comme Linux).
const MAX_FOLLOWED_LINKS: u32 = 40;
/// Nom d'un dossier atteint sans passer par son nom (`/`, `.` ou `..`).
const UNNAMED: &str = "";

/// Que faire si le chemin finit par un lien symbolique.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FinalLink {
    /// Agir sur ce que le lien désigne.
    Follow,
    /// Agir sur le lien lui-même.
    Keep,
}

/// Ce qu'on cherche au bout d'un chemin. Le travail d'une ligne en dépend : il doit être celui du moteur TypeScript.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Goal {
    /// Un nœud existant : chaque composant est parcouru.
    Node,
    /// Un dossier et un nom dans ce dossier : le dernier composant n'est pas parcouru.
    Place,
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
    /// Endroit désigné par `path`, dont le dernier composant peut manquer : pour créer, retirer ou renommer.
    pub(super) fn locate(
        &self,
        path: &str,
        who: &Credentials,
        final_link: FinalLink,
    ) -> Result<Location, VfsError> {
        self.walk(path, who, final_link, Goal::Place)
    }

    /// Suit `path` depuis la racine. Seul le dernier composant peut manquer ; chaque dossier traversé
    /// demande le droit `x`.
    fn walk(
        &self,
        path: &str,
        who: &Credentials,
        final_link: FinalLink,
        goal: Goal,
    ) -> Result<Location, VfsError> {
        check_path_length(path)?;
        let nodes = &self.nodes;
        // Composants restants, le prochain en fin de liste.
        let mut pending: Vec<&str> = components(path).rev().collect();
        let mut is_counted = goal == Goal::Node || has_valid_last_name(&pending);
        let mut directory = NodeArena::ROOT;
        // Dernier nœud atteint : son dossier, son nom et lui-même.
        let mut reached = (directory, UNNAMED, directory);
        let mut followed = 0;

        while let Some(name) = pending.pop() {
            let is_last = pending.is_empty();
            if is_counted && (goal == Goal::Node || !is_last) {
                self.count_steps(1);
            }
            let current = nodes.get(directory);
            if !current.permissions().traversable_by(who) {
                return Err(VfsError::PermissionDenied);
            }
            if name == "." || name == ".." {
                if name == ".." {
                    directory = current.parent();
                }
                reached = (directory, UNNAMED, directory);
                continue;
            }
            check_name_length(name)?;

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
                    pending.extend(components(target).rev());
                    let is_new_place = goal == Goal::Place && is_last;
                    if is_new_place {
                        is_counted = has_valid_last_name(&pending);
                    }
                    if target.starts_with('/') {
                        directory = NodeArena::ROOT;
                    } else if is_new_place && is_counted {
                        // Le moteur TypeScript reprend alors le chemin depuis la racine.
                        self.count_steps(nodes.depth_of(directory));
                    }
                    reached = (directory, UNNAMED, directory);
                }
                NodeContent::Directory(_) => {
                    reached = (directory, name, child);
                    directory = child;
                }
                _ if is_last => reached = (directory, name, child),
                _ => return Err(VfsError::NotADirectory),
            }
        }
        let (parent, name, node) = reached;
        Ok(Location::new(parent, name, Some(node)))
    }

    /// Nœud existant désigné par `path`.
    pub(super) fn find(
        &self,
        path: &str,
        who: &Credentials,
        final_link: FinalLink,
    ) -> Result<NodeId, VfsError> {
        self.walk(path, who, final_link, Goal::Node)?
            .node
            .ok_or(VfsError::NotFound)
    }

    /// Endroit d'un nœud à retirer, à renommer ou à remplacer, sans suivre un lien final. `Busy` pour un dossier
    /// désigné autrement que par son nom : `/`, `.` ou `..`.
    pub(super) fn locate_named(&self, path: &str, who: &Credentials) -> Result<Location, VfsError> {
        let location = self.locate(path, who, FinalLink::Keep)?;
        if location.name == UNNAMED {
            return Err(VfsError::Busy);
        }
        Ok(location)
    }
}

/// Faux pour un endroit dont le nom est trop long : le moteur TypeScript le refuse avant d'en parcourir le dossier, et n'en
/// compte pas les composants. `pending` : les composants de son chemin, le dernier en tête.
fn has_valid_last_name(pending: &[&str]) -> bool {
    let last = pending.first();
    last.is_none_or(|name| check_name_length(name).is_ok())
}

impl Location {
    fn new(parent: NodeId, name: &str, node: Option<NodeId>) -> Self {
        Self {
            parent,
            name: name.to_owned(),
            node,
        }
    }
}
