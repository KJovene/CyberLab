use super::{Credentials, Permissions};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NodeKind {
    File,
    Directory,
    Symlink,
}

/// Numéros d'un périphérique (fichier spécial en mode caractère), affichés par `ls -l`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Device {
    major: u32,
    minor: u32,
}

impl Device {
    /// `/dev/null`
    pub(super) const NULL: Self = Self { major: 1, minor: 3 };

    pub fn major(self) -> u32 {
        self.major
    }

    pub fn minor(self) -> u32 {
        self.minor
    }
}

/// Ce que `stat` et `lstat` renvoient d'un nœud.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NodeInfo {
    kind: NodeKind,
    ino: u64,
    permissions: Permissions,
    mtime_ms: i64,
    size: u64,
    links: u64,
    target: Option<String>,
    device: Option<Device>,
}

impl NodeInfo {
    /// Taille annoncée d'un dossier (un bloc d'ext4).
    pub(super) const DIRECTORY_SIZE: u64 = 4096;

    pub(super) fn new(
        kind: NodeKind,
        ino: u64,
        permissions: Permissions,
        mtime_ms: i64,
        size: u64,
    ) -> Self {
        Self {
            kind,
            ino,
            permissions,
            mtime_ms,
            size,
            links: 1,
            target: None,
            device: None,
        }
    }

    pub(super) fn with_links(self, links: u64) -> Self {
        Self { links, ..self }
    }

    pub(super) fn with_target(self, target: &str) -> Self {
        Self {
            target: Some(target.to_owned()),
            ..self
        }
    }

    pub(super) fn with_device(self, device: Device) -> Self {
        Self {
            device: Some(device),
            ..self
        }
    }

    pub fn kind(&self) -> NodeKind {
        self.kind
    }

    pub fn ino(&self) -> u64 {
        self.ino
    }

    pub fn permissions(&self) -> Permissions {
        self.permissions
    }

    /// Date de modification, en millisecondes depuis 1970 (UTC).
    pub fn mtime_ms(&self) -> i64 {
        self.mtime_ms
    }

    /// Taille en octets (UTF-8) ; pour un lien, celle de sa cible.
    pub fn size(&self) -> u64 {
        self.size
    }

    /// Nombre de noms qui désignent le nœud : pour un dossier, son nom, son `.` et le `..` de chaque sous-dossier.
    pub fn links(&self) -> u64 {
        self.links
    }

    /// Cible d'un lien symbolique, telle qu'écrite.
    pub fn target(&self) -> Option<&str> {
        self.target.as_deref()
    }

    /// Numéros d'un fichier spécial (`/dev/null`).
    pub fn device(&self) -> Option<Device> {
        self.device
    }

    /// Droit d'exécuter un fichier ou de traverser un dossier. Root n'exécute qu'un fichier qui a un bit `x`.
    pub fn executable_by(&self, who: &Credentials) -> bool {
        self.permissions.executable_by(who)
            || (self.kind == NodeKind::Directory && self.permissions.traversable_by(who))
    }

    /// Type et droits comme les affiche `ls -l` : `-rw-r--r--`, `drwxrwxrwt`.
    pub fn mode_text(&self) -> String {
        let kind = match self.kind {
            NodeKind::File if self.device.is_some() => 'c',
            NodeKind::File => '-',
            NodeKind::Directory => 'd',
            NodeKind::Symlink => 'l',
        };
        format!("{kind}{}", self.permissions.mode_text())
    }
}
