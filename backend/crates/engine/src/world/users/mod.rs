//! Utilisateurs et groupes d'une machine.

mod cache;
mod generation;

pub(super) use cache::UserCache;
pub(super) use generation::{SHADOW_GID, is_system_user};

use std::collections::BTreeSet;

use super::accounts::ROOT;
use crate::text::parse_digits;
use crate::vfs::{Credentials, Vfs};

/// Travail compté pour chaque utilisateur ou groupe examiné, en caractères.
const LOOKUP_COST: u64 = 64;
/// Travail compté pour chaque membre d'un groupe.
const MEMBER_COST: u64 = 16;

pub(super) const PASSWD_PATH: &str = "/etc/passwd";
pub(super) const GROUP_PATH: &str = "/etc/group";

/// Utilisateurs et groupes d'une machine : le contenu de `/etc/passwd` et de `/etc/group`, au moment où on les lit.
#[derive(Debug, Clone)]
pub struct UserDatabase {
    users: Vec<User>,
    groups: Vec<Group>,
}

/// Ligne de `/etc/passwd`.
#[derive(Debug, Clone)]
pub struct User {
    name: String,
    uid: u32,
    gid: u32,
    gecos: String,
    home: String,
    shell: String,
}

/// Ligne de `/etc/group`.
#[derive(Debug, Clone)]
pub struct Group {
    name: String,
    gid: u32,
    members: Vec<String>,
}

impl UserDatabase {
    /// Lit les fichiers de comptes d'un disque ; un fichier absent est vide.
    pub(super) fn read_from(files: &Vfs) -> Self {
        let read = |path| files.read(path, Credentials::shared_root());
        Self::parse(
            read(PASSWD_PATH).unwrap_or_default(),
            read(GROUP_PATH).unwrap_or_default(),
        )
    }

    /// Comptes décrits par le contenu de `/etc/passwd` et de `/etc/group` ; une ligne mal formée est ignorée.
    fn parse(passwd: &str, group: &str) -> Self {
        Self {
            users: passwd.split('\n').filter_map(User::parse).collect(),
            groups: group.split('\n').filter_map(Group::parse).collect(),
        }
    }

    pub fn find_user(&self, name: &str) -> Option<&User> {
        self.users.iter().find(|user| user.name == name)
    }

    pub fn find_group(&self, name: &str) -> Option<&Group> {
        self.groups.iter().find(|group| group.name == name)
    }

    /// Nom d'un utilisateur ; son numéro s'il n'a pas de nom, comme dans `ls -l`.
    pub fn user_name(&self, uid: u32) -> String {
        let user = self.users.iter().find(|user| user.uid == uid);
        user.map_or_else(|| uid.to_string(), |user| user.name.clone())
    }

    /// Nom d'un groupe ; son numéro s'il n'a pas de nom.
    pub fn group_name(&self, gid: u32) -> String {
        let group = self.groups.iter().find(|group| group.gid == gid);
        group.map_or_else(|| gid.to_string(), |group| group.name.clone())
    }

    /// Identité d'un utilisateur : son groupe principal, puis ceux dont il est membre. Root en a toujours une, même
    /// si `/etc/passwd` ne le décrit plus.
    pub fn credentials_of(&self, name: &str) -> Option<Credentials> {
        let Some(user) = self.find_user(name) else {
            return (name == ROOT).then(Credentials::root);
        };
        let mut groups = vec![user.gid];
        let mut known = BTreeSet::from([user.gid]);
        for group in &self.groups {
            if group.has_member(name) && known.insert(group.gid) {
                groups.push(group.gid);
            }
        }
        Some(Credentials::new(name, user.uid, user.gid, groups))
    }

    /// Travail pour chercher un utilisateur et ses groupes, en caractères lus.
    pub(crate) fn lookup_work(&self) -> u64 {
        let members = self.groups.iter().map(|group| group.members.len() as u64);
        let accounts = (self.users.len() + self.groups.len()) as u64;
        accounts * LOOKUP_COST + members.sum::<u64>() * MEMBER_COST
    }

    pub(crate) fn user_names(&self) -> impl Iterator<Item = &str> {
        self.users.iter().map(User::name)
    }

    /// Noms sous lesquels un utilisateur peut être désigné comme membre d'un groupe. De deux groupes du même nom, seul
    /// le premier compte.
    pub(super) fn group_names_of(&self, who: &Credentials) -> BTreeSet<&str> {
        let own: BTreeSet<u32> = who.groups().iter().copied().chain([who.gid()]).collect();
        let mut seen = BTreeSet::new();
        let first_of_name = self.groups.iter().filter(|group| seen.insert(&group.name));
        first_of_name
            .filter(|group| own.contains(&group.gid))
            .map(|group| group.name.as_str())
            .collect()
    }

    /// Nombre de groupes, pour mesurer le travail de [`UserDatabase::group_names_of`].
    pub(super) fn group_count(&self) -> u64 {
        self.groups.len() as u64
    }

    pub(super) fn passwd_file(&self) -> String {
        self.users.iter().map(User::line).collect()
    }

    pub(super) fn group_file(&self) -> String {
        self.groups.iter().map(Group::line).collect()
    }
}

impl User {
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

    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn uid(&self) -> u32 {
        self.uid
    }

    pub fn home(&self) -> &str {
        &self.home
    }

    pub fn shell(&self) -> &str {
        &self.shell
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

    fn line(&self) -> String {
        let members = self.members.join(",");
        format!("{}:x:{}:{members}\n", self.name, self.gid)
    }

    pub fn gid(&self) -> u32 {
        self.gid
    }

    fn has_member(&self, name: &str) -> bool {
        self.members.iter().any(|member| member == name)
    }
}
