/// Propriétaire, groupe, droits et âge imposés à un nœud par la mission ; ce qui n'est pas donné ne change pas.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct NodeAttributes {
    pub(super) owner: Option<u32>,
    pub(super) group: Option<u32>,
    pub(super) mode: Option<u32>,
    /// Millisecondes écoulées depuis la dernière modification, au début de la partie.
    pub(super) age_ms: Option<i64>,
}

impl NodeAttributes {
    pub fn owner(self, uid: u32) -> Self {
        Self {
            owner: Some(uid),
            ..self
        }
    }

    pub fn group(self, gid: u32) -> Self {
        Self {
            group: Some(gid),
            ..self
        }
    }

    pub fn mode(self, mode: u32) -> Self {
        Self {
            mode: Some(mode),
            ..self
        }
    }

    /// Modifié `seconds` secondes avant le début de la partie.
    pub fn modified_ago(self, seconds: i64) -> Self {
        Self {
            age_ms: Some(seconds.saturating_mul(1000)),
            ..self
        }
    }
}
