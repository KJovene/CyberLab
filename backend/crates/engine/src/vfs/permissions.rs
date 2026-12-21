const READ: u32 = 0o4;
const EXECUTE: u32 = 0o1;
/// Bits `rwx` des trois classes et bits spéciaux (setuid, setgid, sticky).
const MODE_MASK: u32 = 0o7777;

/// Identité sous laquelle on accède aux fichiers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Credentials {
    user: String,
    uid: u32,
    gid: u32,
    groups: Vec<u32>,
}

impl Credentials {
    pub fn new(user: impl Into<String>, uid: u32, gid: u32, groups: Vec<u32>) -> Self {
        Self {
            user: user.into(),
            uid,
            gid,
            groups,
        }
    }

    /// Identité des services simulés et de la préparation du monde.
    pub fn root() -> Self {
        Self::new("root", 0, 0, vec![0])
    }

    pub fn user(&self) -> &str {
        &self.user
    }

    pub fn uid(&self) -> u32 {
        self.uid
    }

    pub fn gid(&self) -> u32 {
        self.gid
    }

    /// Groupes supplémentaires.
    pub fn groups(&self) -> &[u32] {
        &self.groups
    }

    fn is_root(&self) -> bool {
        self.uid == 0
    }

    fn belongs_to(&self, group: u32) -> bool {
        self.gid == group || self.groups.contains(&group)
    }
}

/// Propriétaire, groupe et mode d'un nœud, avec les règles d'accès Unix.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Permissions {
    owner: u32,
    group: u32,
    mode: u32,
}

impl Permissions {
    pub fn new(owner: u32, group: u32, mode: u32) -> Self {
        Self {
            owner,
            group,
            mode: mode & MODE_MASK,
        }
    }

    pub fn owner(self) -> u32 {
        self.owner
    }

    pub fn group(self) -> u32 {
        self.group
    }

    pub fn mode(self) -> u32 {
        self.mode
    }

    /// Les mêmes propriétaire et groupe, avec un autre mode.
    pub(super) fn with_mode(self, mode: u32) -> Self {
        Self::new(self.owner, self.group, mode)
    }

    pub(super) fn readable_by(self, who: &Credentials) -> bool {
        who.is_root() || self.bits_for(who) & READ != 0
    }

    /// Droit de traverser un dossier ; root traverse tous les dossiers.
    pub(super) fn traversable_by(self, who: &Credentials) -> bool {
        who.is_root() || self.bits_for(who) & EXECUTE != 0
    }

    /// Bits `rwx` d'une seule classe : propriétaire, sinon groupe, sinon autres.
    fn bits_for(self, who: &Credentials) -> u32 {
        let shift = if who.uid == self.owner {
            6
        } else if who.belongs_to(self.group) {
            3
        } else {
            0
        };
        (self.mode >> shift) & 0o7
    }
}
