use std::sync::LazyLock;

const READ: u32 = 0o4;
const WRITE: u32 = 0o2;
const EXECUTE: u32 = 0o1;
/// Bits `x` des trois classes.
const ANY_EXECUTE: u32 = 0o111;
const GROUP_EXECUTE: u32 = 0o010;
const SETUID: u32 = 0o4000;
const SETGID: u32 = 0o2000;
const STICKY: u32 = 0o1000;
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

    /// La même, partagée : pour les lectures du moteur lui-même, trop fréquentes pour la refaire à chaque fois.
    pub(crate) fn shared_root() -> &'static Self {
        static ROOT: LazyLock<Credentials> = LazyLock::new(Credentials::root);
        &ROOT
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

    pub fn is_root(&self) -> bool {
        self.uid == 0
    }

    /// Vrai pour le groupe principal et pour les groupes supplémentaires.
    pub fn belongs_to(&self, group: u32) -> bool {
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

    pub fn readable_by(self, who: &Credentials) -> bool {
        who.is_root() || self.bits_for(who) & READ != 0
    }

    pub fn writable_by(self, who: &Credentials) -> bool {
        who.is_root() || self.bits_for(who) & WRITE != 0
    }

    /// Droit d'exécuter un fichier : root lui-même a besoin d'un bit `x`.
    pub(super) fn executable_by(self, who: &Credentials) -> bool {
        if who.is_root() {
            self.mode & ANY_EXECUTE != 0
        } else {
            self.bits_for(who) & EXECUTE != 0
        }
    }

    /// Droit de traverser un dossier ; root traverse tous les dossiers.
    pub(super) fn traversable_by(self, who: &Credentials) -> bool {
        who.is_root() || self.executable_by(who)
    }

    /// Droits d'un nœud créé dans un dossier qui a ces droits-ci, par `owner` et son groupe `group`. Un dossier
    /// setgid donne son groupe à ses fichiers, et aussi son bit à ses sous-dossiers.
    pub(super) fn for_child(self, owner: u32, group: u32, mode: u32, is_directory: bool) -> Self {
        if self.mode & SETGID == 0 {
            return Self::new(owner, group, mode);
        }
        let inherited = if is_directory { SETGID } else { 0 };
        Self::new(owner, self.group, mode | inherited)
    }

    /// Vrai si, dans ce dossier, chacun ne supprime que ce qui lui appartient (`/tmp`).
    pub(super) fn is_sticky(self) -> bool {
        self.mode & STICKY != 0
    }

    /// Les mêmes propriétaire et groupe, avec un autre mode.
    pub(super) fn with_mode(self, mode: u32) -> Self {
        Self::new(self.owner, self.group, mode)
    }

    pub(super) fn without_setgid(self) -> Self {
        self.with_mode(self.mode & !SETGID)
    }

    /// Droits d'un fichier après un changement de propriétaire ou de groupe : il perd setuid, et setgid s'il est
    /// exécutable par son groupe.
    pub(super) fn without_privileges(self) -> Self {
        let cleared = if self.mode & GROUP_EXECUTE != 0 {
            SETUID | SETGID
        } else {
            SETUID
        };
        self.with_mode(self.mode & !cleared)
    }

    /// Les trois classes à la suite : `rwxr-xr-x`, avec `s` et `t` pour les bits spéciaux, en majuscule sans `x`.
    pub(super) fn mode_text(self) -> String {
        [(6, SETUID, 's'), (3, SETGID, 's'), (0, STICKY, 't')]
            .into_iter()
            .flat_map(|(shift, special, mark)| {
                let bits = self.mode >> shift;
                let execute = match (self.mode & special != 0, bits & EXECUTE != 0) {
                    (true, true) => mark,
                    (true, false) => mark.to_ascii_uppercase(),
                    (false, true) => 'x',
                    (false, false) => '-',
                };
                let read = if bits & READ != 0 { 'r' } else { '-' };
                let write = if bits & WRITE != 0 { 'w' } else { '-' };
                [read, write, execute]
            })
            .collect()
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
