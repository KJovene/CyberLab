//! Utilisateurs et groupes d'une machine neuve : ceux du système, puis ceux des comptes déclarés.

use std::collections::BTreeSet;

use super::{Group, User, UserDatabase};
use crate::world::accounts::{Account, FIRST_ID, ROOT};

const NOLOGIN: &str = "/usr/sbin/nologin";

const SYSTEM_USERS: [(&str, u32, &str, &str); 6] = [
    (ROOT, 0, "/root", "/bin/bash"),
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
pub(in crate::world) const SHADOW_GID: u32 = 42;

/// Vrai pour un utilisateur que toute machine possède, root compris.
pub(in crate::world) fn is_system_user(name: &str) -> bool {
    SYSTEM_USERS.iter().any(|(system, ..)| *system == name)
}

impl UserDatabase {
    /// Comptes du système, puis ceux de `accounts` : un compte qui existe déjà garde sa première description.
    pub(in crate::world) fn with_accounts(accounts: &[Account]) -> Self {
        let mut draft = Draft {
            users: SYSTEM_USERS.map(system_user).into(),
            groups: SYSTEM_GROUPS
                .map(|(name, gid)| Group::new(name, gid))
                .into(),
        };
        let mut ids = FreeIds::besides(&draft, accounts);
        for account in accounts {
            draft.add_user(account, &mut ids);
        }
        // Les groupes personnels existent tous : les autres se créent au besoin, avec les numéros suivants.
        for account in accounts {
            for name in account.groups() {
                draft.join_group(account.user(), name, &mut ids);
            }
        }
        Self::new(draft.users, draft.groups)
    }
}

/// Comptes en cours d'écriture.
struct Draft {
    users: Vec<User>,
    groups: Vec<Group>,
}

impl Draft {
    /// Ajoute un compte et, si aucun groupe n'a le numéro du sien, son groupe personnel.
    fn add_user(&mut self, account: &Account, ids: &mut FreeIds) {
        let name = account.user();
        if self.users.iter().any(|user| user.name == name) {
            return;
        }
        let uid = account.uid().unwrap_or_else(|| ids.take());
        let gid = account.gid().unwrap_or(uid);
        if !self.groups.iter().any(|group| group.gid == gid) {
            self.groups.push(Group::new(name, gid));
        }
        self.users.push(User {
            name: name.to_owned(),
            uid,
            gid,
            gecos: format!("{name},,,"),
            home: account.home(),
            shell: account.shell().to_owned(),
        });
    }

    /// Inscrit un utilisateur dans un groupe, créé s'il n'existe pas.
    fn join_group(&mut self, user: &str, name: &str, ids: &mut FreeIds) {
        let position = self.groups.iter().position(|group| group.name == name);
        let position = position.unwrap_or_else(|| {
            self.groups.push(Group::new(name, ids.take()));
            self.groups.len() - 1
        });
        let group = &mut self.groups[position];
        if !group.has_member(user) {
            if !group.members.is_empty() {
                group.members.push(',');
            }
            group.members.push_str(user);
        }
    }
}

fn system_user((name, id, home, shell): (&str, u32, &str, &str)) -> User {
    User {
        name: name.to_owned(),
        uid: id,
        gid: id,
        gecos: name.to_owned(),
        home: home.to_owned(),
        shell: shell.to_owned(),
    }
}

/// Numéros libres à partir de 1000, ni ceux d'un utilisateur ni ceux d'un groupe. Ceux que des comptes imposent sont
/// réservés d'avance.
struct FreeIds {
    used: BTreeSet<u32>,
    next: u32,
}

impl FreeIds {
    fn besides(draft: &Draft, accounts: &[Account]) -> Self {
        let users = draft.users.iter().map(|user| user.uid);
        let groups = draft.groups.iter().map(|group| group.gid);
        let imposed = accounts.iter().flat_map(|a| [a.uid(), a.gid()]).flatten();
        Self {
            used: users.chain(groups).chain(imposed).collect(),
            next: FIRST_ID,
        }
    }

    fn take(&mut self) -> u32 {
        while !self.used.insert(self.next) {
            self.next += 1;
        }
        self.next
    }
}
