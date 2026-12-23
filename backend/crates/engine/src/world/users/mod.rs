//! Utilisateurs et groupes d'une machine.

mod cache;
mod generation;
mod index;

pub(super) use cache::UserCache;
pub(super) use generation::{SHADOW_GID, is_system_user};

use super::accounts::ROOT;
use crate::text::{WrittenLines, parse_digits};
use crate::vfs::{Credentials, Vfs};
use index::Index;

pub(super) const PASSWD_PATH: &str = "/etc/passwd";
pub(super) const GROUP_PATH: &str = "/etc/group";

/// Utilisateurs et groupes d'une machine : le contenu de `/etc/passwd` et de `/etc/group`, au moment où on les lit.
#[derive(Debug)]
pub struct UserDatabase {
    users: Vec<User>,
    groups: Vec<Group>,
    index: Index,
}

/// Ligne de `/etc/passwd`.
#[derive(Debug)]
pub struct User {
    name: String,
    uid: u32,
    gid: u32,
    gecos: String,
    home: String,
    shell: String,
}

/// Ligne de `/etc/group`.
#[derive(Debug)]
pub struct Group {
    name: String,
    gid: u32,
    /// Séparés par des virgules, comme dans le fichier.
    members: String,
}

impl UserDatabase {
    fn new(users: Vec<User>, groups: Vec<Group>) -> Self {
        let index = Index::of(&users, &groups);
        Self {
            users,
            groups,
            index,
        }
    }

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
        Self::new(of_lines(passwd, User::parse), of_lines(group, Group::parse))
    }

    pub fn find_user(&self, name: &str) -> Option<&User> {
        self.index.user_named(name, &self.users)
    }

    pub fn find_group(&self, name: &str) -> Option<&Group> {
        self.index.group_named(name, &self.groups)
    }

    /// Nom d'un utilisateur ; son numéro s'il n'a pas de nom, comme dans `ls -l`.
    pub fn user_name(&self, uid: u32) -> String {
        let user = self.index.user_numbered(uid, &self.users);
        user.map_or_else(|| uid.to_string(), |user| user.name.clone())
    }

    /// Nom d'un groupe ; son numéro s'il n'a pas de nom.
    pub fn group_name(&self, gid: u32) -> String {
        let group = self.index.group_numbered(gid, &self.groups);
        group.map_or_else(|| gid.to_string(), |group| group.name.clone())
    }

    /// Identité d'un utilisateur : son groupe principal, puis ceux dont il est membre. Root en a toujours une, même
    /// si `/etc/passwd` ne le décrit plus.
    pub fn credentials_of(&self, name: &str) -> Option<Credentials> {
        let Some(user) = self.find_user(name) else {
            return (name == ROOT).then(Credentials::root);
        };
        let others = self.index.groups_of(name, &self.groups);
        let others = others.filter(|gid| *gid != user.gid);
        let groups = [user.gid].into_iter().chain(others).collect();
        Some(Credentials::new(name, user.uid, user.gid, groups))
    }

    pub(super) fn user_names(&self) -> impl Iterator<Item = &str> {
        self.users.iter().map(User::name)
    }

    pub(super) fn passwd_file(&self) -> String {
        self.users.iter().map(User::line).collect()
    }

    pub(super) fn group_file(&self) -> String {
        self.groups.iter().map(Group::line).collect()
    }
}

fn of_lines<T>(text: &str, parse: fn(&str) -> Option<T>) -> Vec<T> {
    let lines = WrittenLines::of(text);
    lines.filter_map(|(_, line)| parse(line)).collect()
}

impl User {
    fn parse(line: &str) -> Option<Self> {
        let fields: Vec<&str> = line.splitn(8, ':').collect();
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
            members: String::new(),
        }
    }

    fn parse(line: &str) -> Option<Self> {
        let fields: Vec<&str> = line.splitn(5, ':').collect();
        let [name, _, gid, members, ..] = fields[..] else {
            return None;
        };
        Some(Self {
            name: name.to_owned(),
            gid: parse_digits(gid)?,
            members: members.to_owned(),
        })
    }

    fn line(&self) -> String {
        let Self { name, gid, members } = self;
        format!("{name}:x:{gid}:{members}\n")
    }

    pub fn gid(&self) -> u32 {
        self.gid
    }

    fn has_member(&self, name: &str) -> bool {
        self.members.split(',').any(|member| member == name)
    }
}
