use std::sync::LazyLock;

use super::{Credentials, Permissions};

static ROOT: LazyLock<Credentials> = LazyLock::new(Credentials::root);

/// Qui modifie le disque, et quand : reçu par toute opération qui écrit.
#[derive(Debug, Clone, Copy)]
pub struct Author<'a> {
    who: &'a Credentials,
    now_ms: i64,
    /// Ce qu'il crée appartient au propriétaire du dossier, et non à lui.
    is_world: bool,
}

impl<'a> Author<'a> {
    /// `now_ms` : heure simulée, en millisecondes depuis 1970 (UTC).
    pub fn new(who: &'a Credentials, now_ms: i64) -> Self {
        Self {
            who,
            now_ms,
            is_world: false,
        }
    }

    pub(super) fn who(&self) -> &'a Credentials {
        self.who
    }

    pub(super) fn now_ms(&self) -> i64 {
        self.now_ms
    }

    /// Propriétaire et groupe de ce qu'il crée dans un dossier.
    pub(super) fn owner_in(&self, directory: Permissions) -> (u32, u32) {
        if self.is_world {
            (directory.owner(), directory.group())
        } else {
            (self.who.uid(), self.who.gid())
        }
    }
}

impl Author<'static> {
    /// Le monde lui-même : les droits de root, mais ce qu'il crée prend le propriétaire et le groupe du dossier.
    pub fn world(now_ms: i64) -> Self {
        Self {
            who: &ROOT,
            now_ms,
            is_world: true,
        }
    }
}
