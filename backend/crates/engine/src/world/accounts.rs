use crate::text::parse_digits;
use crate::vfs::{Credentials, Vfs};

pub(super) const PASSWD_PATH: &str = "/etc/passwd";
pub(super) const GROUP_PATH: &str = "/etc/group";

const NOLOGIN: &str = "/usr/sbin/nologin";
/// Premier numéro donné aux comptes des personnes, comme sur Debian.
const FIRST_ID: u32 = 1000;

const SYSTEM_USERS: [(&str, u32, &str, &str); 6] = [
    ("root", 0, "/root", "/bin/bash"),
    ("daemon", 1, "/usr/sbin", NOLOGIN),
    ("bin", 2, "/bin", NOLOGIN),
    ("sys", 3, "/dev", NOLOGIN),
    ("www-data", 33, "/var/www", NOLOGIN),
    ("nobody", 65534, "/nonexistent", NOLOGIN),
];

const SYSTEM_GROUPS: [(&str, u32); 13] = [
    ("root", 0),
    ("daemon", 1),
    ("bin", 2),
    ("sys", 3),
    ("adm", 4),
    ("tty", 5),
    ("disk", 6),
    ("sudo", 27),
    ("www-data", 33),
    ("shadow", SHADOW_GID),
    ("users", 100),
    ("crontab", 101),
    ("nogroup", 65534),
];

/// Groupe qui peut lire `/etc/shadow`.
pub(super) const SHADOW_GID: u32 = 42;

/// Nom et mot de passe du compte du joueur.
pub(super) const PLAYER: &str = "recrue";

/// Identité du joueur si les comptes de sa machine ne le décrivent pas.
pub(super) fn default_player() -> Credentials {
    Credentials::new(PLAYER, FIRST_ID, FIRST_ID, vec![FIRST_ID])
}

/// Compte d'une personne sur une machine.
#[derive(Debug, Clone)]
pub(super) struct Account {
    user: String,
    password: String,
    groups: Vec<String>,
}

impl Account {
    /// Compte du joueur sur sa machine.
    pub(super) fn player() -> Self {
        Self {
            user: PLAYER.to_owned(),
            password: PLAYER.to_owned(),
            groups: vec!["sudo".to_owned()],
        }
    }

    pub(super) fn user(&self) -> &str {
        &self.user
    }

    pub(super) fn password(&self) -> &str {
        &self.password
    }

    pub(super) fn home(&self) -> String {
        format!("/home/{}", self.user)
    }
}

/// Utilisateurs et groupes d'une machine : le contenu de `/etc/passwd` et de `/etc/group`.
#[derive(Debug)]
pub(super) struct UserDatabase {
    users: Vec<User>,
    groups: Vec<Group>,
}

#[derive(Debug)]
struct User {
    name: String,
    uid: u32,
    gid: u32,
    gecos: String,
    home: String,
    shell: String,
}

#[derive(Debug)]
struct Group {
    name: String,
    gid: u32,
    members: Vec<String>,
}

impl UserDatabase {
    /// Comptes du système, puis ceux de `accounts`, numérotés à partir de 1000.
    pub(super) fn with_accounts(accounts: &[Account]) -> Self {
        let mut database = Self {
            users: SYSTEM_USERS.map(User::system).into(),
            groups: SYSTEM_GROUPS
                .map(|(name, gid)| Group::new(name, gid))
                .into(),
        };
        for (id, account) in (FIRST_ID..).zip(accounts) {
            database.add(account, id);
        }
        database
    }

    /// Lit les fichiers de comptes d'une machine ; un fichier absent est vide, une ligne mal formée ignorée.
    pub(super) fn read_from(files: &Vfs) -> Self {
        let read = |path| files.read(path, &Credentials::root()).unwrap_or_default();
        Self {
            users: read(PASSWD_PATH)
                .split('\n')
                .filter_map(User::parse)
                .collect(),
            groups: read(GROUP_PATH)
                .split('\n')
                .filter_map(Group::parse)
                .collect(),
        }
    }

    pub(super) fn user_names(&self) -> impl Iterator<Item = &str> {
        self.users.iter().map(|user| user.name.as_str())
    }

    /// Identité d'un utilisateur : son groupe principal, puis ceux dont il est membre.
    pub(super) fn credentials_of(&self, name: &str) -> Option<Credentials> {
        let user = self.users.iter().find(|user| user.name == name)?;
        let mut groups = vec![user.gid];
        for group in &self.groups {
            if group.has_member(name) && !groups.contains(&group.gid) {
                groups.push(group.gid);
            }
        }
        Some(Credentials::new(name, user.uid, user.gid, groups))
    }

    pub(super) fn passwd_file(&self) -> String {
        self.users.iter().map(User::line).collect()
    }

    pub(super) fn group_file(&self) -> String {
        self.groups.iter().map(Group::line).collect()
    }

    /// Ajoute un compte et son groupe personnel, de même numéro.
    fn add(&mut self, account: &Account, id: u32) {
        for group in &mut self.groups {
            if account.groups.contains(&group.name) {
                group.members.push(account.user.clone());
            }
        }
        self.groups.push(Group::new(&account.user, id));
        self.users.push(User {
            name: account.user.clone(),
            uid: id,
            gid: id,
            gecos: format!("{},,,", account.user),
            home: account.home(),
            shell: "/bin/bash".to_owned(),
        });
    }
}

impl User {
    fn system((name, id, home, shell): (&str, u32, &str, &str)) -> Self {
        Self {
            name: name.to_owned(),
            uid: id,
            gid: id,
            gecos: name.to_owned(),
            home: home.to_owned(),
            shell: shell.to_owned(),
        }
    }

    fn parse(line: &str) -> Option<Self> {
        let fields: Vec<&str> = line.split(':').collect();
        let [name, _, uid, gid, gecos, home, shell, ..] = fields[..] else {
            return None;
        };
        Some(Self {
            name: name.to_owned(),
            uid: parse_digits(uid)?,
            gid: parse_digits(gid)?,
            gecos: gecos.to_owned(),
            home: home.to_owned(),
            shell: shell.to_owned(),
        })
    }

    fn line(&self) -> String {
        let Self {
            name,
            uid,
            gid,
            gecos,
            home,
            shell,
        } = self;
        format!("{name}:x:{uid}:{gid}:{gecos}:{home}:{shell}\n")
    }
}

impl Group {
    fn new(name: &str, gid: u32) -> Self {
        Self {
            name: name.to_owned(),
            gid,
            members: Vec::new(),
        }
    }

    fn parse(line: &str) -> Option<Self> {
        let fields: Vec<&str> = line.split(':').collect();
        let [name, _, gid, members, ..] = fields[..] else {
            return None;
        };
        Some(Self {
            name: name.to_owned(),
            gid: parse_digits(gid)?,
            members: members
                .split(',')
                .filter(|member| !member.is_empty())
                .map(str::to_owned)
                .collect(),
        })
    }

    fn has_member(&self, name: &str) -> bool {
        self.members.iter().any(|member| member == name)
    }

    fn line(&self) -> String {
        let members = self.members.join(",");
        format!("{}:x:{}:{members}\n", self.name, self.gid)
    }
}
