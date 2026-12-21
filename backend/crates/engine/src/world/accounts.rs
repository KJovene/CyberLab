/// Compte du joueur sur sa machine, et son mot de passe.
pub(super) const PLAYER: &str = "recrue";
pub(super) const ROOT: &str = "root";
/// Premier numéro donné aux comptes des personnes, comme sur Debian. C'est celui du joueur.
pub(super) const FIRST_ID: u32 = 1000;

/// Compte d'une machine, déclaré par la mission : `su`, `sudo`, SSH et FTP le reconnaissent. Les fichiers
/// `/etc/passwd`, `/etc/group` et `/etc/shadow` en sont tirés.
#[derive(Debug, Clone)]
pub struct Account {
    user: String,
    password: String,
    uid: Option<u32>,
    gid: Option<u32>,
    groups: Vec<String>,
    home: Option<String>,
    shell: String,
}

impl Account {
    /// Compte sous `/home`, avec `/bin/bash` et les premiers numéros libres à partir de 1000. Un mot de passe vide
    /// verrouille le compte : personne ne s'y connecte.
    pub fn new(user: impl Into<String>, password: impl Into<String>) -> Self {
        Self {
            user: user.into(),
            password: password.into(),
            uid: None,
            gid: None,
            groups: Vec::new(),
            home: None,
            shell: "/bin/bash".to_owned(),
        }
    }

    /// Compte du joueur sur sa machine.
    pub(super) fn player() -> Self {
        Self::new(PLAYER, PLAYER)
            .with_uid(FIRST_ID)
            .with_gid(FIRST_ID)
            .with_groups(["sudo"])
    }

    pub fn with_uid(mut self, uid: u32) -> Self {
        self.uid = Some(uid);
        self
    }

    /// Groupe principal ; par défaut, un groupe personnel de même numéro que le compte.
    pub fn with_gid(mut self, gid: u32) -> Self {
        self.gid = Some(gid);
        self
    }

    /// Groupes supplémentaires, par leur nom ; ceux qui n'existent pas sont créés.
    pub fn with_groups<T: Into<String>>(mut self, groups: impl IntoIterator<Item = T>) -> Self {
        self.groups = groups.into_iter().map(Into::into).collect();
        self
    }

    /// Dossier personnel ; par défaut `/root` pour root, `/home/<nom>` pour les autres.
    pub fn with_home(mut self, home: impl Into<String>) -> Self {
        self.home = Some(home.into());
        self
    }

    pub fn with_shell(mut self, shell: impl Into<String>) -> Self {
        self.shell = shell.into();
        self
    }

    pub(super) fn user(&self) -> &str {
        &self.user
    }

    pub(super) fn is_root(&self) -> bool {
        self.user == ROOT
    }

    /// Mot de passe ; `None` si le compte est verrouillé.
    pub(super) fn password(&self) -> Option<&str> {
        Some(self.password.as_str()).filter(|password| !password.is_empty())
    }

    pub(super) fn uid(&self) -> Option<u32> {
        self.uid
    }

    pub(super) fn gid(&self) -> Option<u32> {
        self.gid
    }

    pub(super) fn groups(&self) -> &[String] {
        &self.groups
    }

    pub(super) fn home(&self) -> String {
        match &self.home {
            Some(home) => home.clone(),
            None if self.is_root() => "/root".to_owned(),
            None => format!("/home/{}", self.user),
        }
    }

    pub(super) fn shell(&self) -> &str {
        &self.shell
    }
}
