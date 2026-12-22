//! Droits, propriétaire et date d'un nœud existant.

use super::node::NodeContent;
use super::{Author, FinalLink, Permissions, Vfs, VfsError};

impl Vfs {
    /// Change les droits d'un nœud, liens suivis (`chmod`) : réservé à son propriétaire et à root. Un fichier dont on
    /// n'est pas du groupe ne peut pas recevoir le bit setgid : il est retiré sans erreur, comme sous Linux.
    pub fn set_mode(&mut self, path: &str, mode: u32, author: &Author<'_>) -> Result<(), VfsError> {
        let who = author.who();
        let id = self.find(path, who, FinalLink::Follow)?;
        let node = self.nodes.get_mut(id);
        if !node.is_controlled_by(who) {
            return Err(VfsError::NotPermitted);
        }
        let permissions = node.permissions().with_mode(mode);
        let may_be_setgid =
            who.is_root() || node.is_directory() || who.belongs_to(permissions.group());
        node.set_permissions(if may_be_setgid {
            permissions
        } else {
            permissions.without_setgid()
        });
        Ok(())
    }

    /// Change le propriétaire et le groupe d'un nœud (`chown`) ; `None` : inchangé. Seul root change le
    /// propriétaire ; le propriétaire peut donner le nœud à un de ses groupes. Un fichier y perd ses bits setuid et
    /// setgid, comme sous Linux.
    pub fn set_owner(
        &mut self,
        path: &str,
        owner: Option<u32>,
        group: Option<u32>,
        final_link: FinalLink,
        author: &Author<'_>,
    ) -> Result<(), VfsError> {
        let who = author.who();
        let id = self.find(path, who, final_link)?;
        let node = self.nodes.get_mut(id);
        let current = node.permissions();
        let new_owner = owner.unwrap_or(current.owner());
        let new_group = group.unwrap_or(current.group());
        let keeps_owner = new_owner == current.owner();
        let may_give_group = new_group == current.group() || who.belongs_to(new_group);
        let is_allowed = node.is_controlled_by(who) && keeps_owner && may_give_group;
        if !who.is_root() && !is_allowed {
            return Err(VfsError::NotPermitted);
        }
        let permissions = Permissions::new(new_owner, new_group, current.mode());
        let is_file = matches!(
            node.content(),
            NodeContent::File(_) | NodeContent::NullDevice
        );
        let loses_privileges = is_file && (owner.is_some() || group.is_some());
        node.set_permissions(if loses_privileges {
            permissions.without_privileges()
        } else {
            permissions
        });
        Ok(())
    }

    /// Impose la date de modification d'un nœud, liens suivis (`cp -p`, `touch -d`) : réservé à son propriétaire et à
    /// root.
    pub fn set_mtime(
        &mut self,
        path: &str,
        mtime_ms: i64,
        author: &Author<'_>,
    ) -> Result<(), VfsError> {
        let id = self.find(path, author.who(), FinalLink::Follow)?;
        let node = self.nodes.get_mut(id);
        if !node.is_controlled_by(author.who()) {
            return Err(VfsError::NotPermitted);
        }
        node.set_mtime_ms(mtime_ms);
        Ok(())
    }

    /// Prépare un monde : impose le propriétaire, le groupe et le mode d'un nœud, sans contrôle et sans suivre un lien
    /// final.
    pub(crate) fn set_permissions(
        &mut self,
        path: &str,
        permissions: Permissions,
    ) -> Result<(), VfsError> {
        let id = self.find_as_root(path)?;
        self.nodes.get_mut(id).set_permissions(permissions);
        Ok(())
    }

    /// Prépare un monde : impose la date d'un nœud, sans suivre un lien final.
    pub(crate) fn impose_mtime(&mut self, path: &str, mtime_ms: i64) -> Result<(), VfsError> {
        let id = self.find_as_root(path)?;
        self.nodes.get_mut(id).set_mtime_ms(mtime_ms);
        Ok(())
    }

    /// Prépare un monde : donne un nœud et tout ce qu'il contient à un propriétaire et à un groupe ; les modes ne
    /// changent pas.
    pub(crate) fn assign_tree(
        &mut self,
        path: &str,
        owner: u32,
        group: u32,
    ) -> Result<(), VfsError> {
        let mut pending = vec![self.find_as_root(path)?];
        while let Some(id) = pending.pop() {
            let node = self.nodes.get_mut(id);
            let mode = node.permissions().mode();
            node.set_permissions(Permissions::new(owner, group, mode));
            pending.extend(node.children().into_iter().flat_map(|names| names.values()));
        }
        Ok(())
    }
}
