use std::collections::BTreeSet;

use super::{Group, User};

/// Positions des comptes dans leur fichier, triées pour en trouver un sans tout parcourir. De deux comptes du même nom ou
/// du même numéro, seul le premier compte.
#[derive(Debug)]
pub(super) struct Index {
    users_by_name: Vec<u32>,
    users_by_uid: Vec<u32>,
    groups_by_name: Vec<u32>,
    groups_by_gid: Vec<u32>,
    /// Par nom de membre, puis dans l'ordre du fichier.
    memberships: Vec<Membership>,
}

/// Un membre d'un groupe. D'un même membre, chaque numéro de groupe n'est gardé qu'une fois.
#[derive(Debug, Clone, Copy)]
struct Membership {
    group: u32,
    /// Place de son nom dans la liste des membres du groupe.
    start: u32,
    end: u32,
}

impl Membership {
    fn name(self, groups: &[Group]) -> &str {
        let members = &groups[self.group as usize].members;
        &members[self.start as usize..self.end as usize]
    }

    fn gid(self, groups: &[Group]) -> u32 {
        groups[self.group as usize].gid
    }
}

impl Index {
    pub(super) fn of(users: &[User], groups: &[Group]) -> Self {
        Self {
            users_by_name: sorted(users, |user| user.name.as_str()),
            users_by_uid: sorted(users, |user| user.uid),
            groups_by_name: sorted(groups, |group| group.name.as_str()),
            groups_by_gid: sorted(groups, |group| group.gid),
            memberships: memberships(groups),
        }
    }

    pub(super) fn user_named<'u>(&self, name: &str, users: &'u [User]) -> Option<&'u User> {
        find(&self.users_by_name, users, |user| {
            user.name.as_str().cmp(name)
        })
    }

    pub(super) fn user_numbered<'u>(&self, uid: u32, users: &'u [User]) -> Option<&'u User> {
        find(&self.users_by_uid, users, |user| user.uid.cmp(&uid))
    }

    pub(super) fn group_named<'g>(&self, name: &str, groups: &'g [Group]) -> Option<&'g Group> {
        let compare = |group: &Group| group.name.as_str().cmp(name);
        find(&self.groups_by_name, groups, compare)
    }

    pub(super) fn group_numbered<'g>(&self, gid: u32, groups: &'g [Group]) -> Option<&'g Group> {
        find(&self.groups_by_gid, groups, |group| group.gid.cmp(&gid))
    }

    /// Numéros des groupes dont `name` est membre, chacun une fois, dans l'ordre du fichier.
    pub(super) fn groups_of(&self, name: &str, groups: &[Group]) -> impl Iterator<Item = u32> {
        let all = &self.memberships;
        let start = all.partition_point(|member| member.name(groups) < name);
        let own = &all[start..];
        let end = own.partition_point(|member| member.name(groups) == name);
        own[..end].iter().map(|member| member.gid(groups))
    }
}

/// Positions des éléments, triées par clé ; d'une même clé, seule la première.
fn sorted<'i, T, K: Ord>(items: &'i [T], key: impl Fn(&'i T) -> K) -> Vec<u32> {
    let mut positions: Vec<u32> = (0..).zip(items).map(|(position, _)| position).collect();
    let key_at = |position: &u32| key(&items[*position as usize]);
    positions.sort_by_key(key_at);
    positions.dedup_by(|next, first| key_at(next) == key_at(first));
    positions
}

fn find<'i, T>(
    positions: &[u32],
    items: &'i [T],
    compare: impl Fn(&T) -> std::cmp::Ordering,
) -> Option<&'i T> {
    let found = positions.binary_search_by(|position| compare(&items[*position as usize]));
    found.ok().map(|index| &items[positions[index] as usize])
}

fn memberships(groups: &[Group]) -> Vec<Membership> {
    let mut all = Vec::new();
    for (group, described) in (0..).zip(groups) {
        let mut start = 0;
        for name in described.members.split(',') {
            let end = start + name.len() as u32;
            if !name.is_empty() {
                all.push(Membership { group, start, end });
            }
            start = end + 1;
        }
    }
    all.sort_by(|a, b| a.name(groups).cmp(b.name(groups)));
    // Un groupe cite souvent le même membre des milliers de fois : ces répétitions se suivent.
    all.dedup_by(|next, first| {
        next.group == first.group && next.name(groups) == first.name(groups)
    });
    let mut current = "";
    let mut known = BTreeSet::new();
    all.retain(|member| {
        let name = member.name(groups);
        if name != current {
            current = name;
            known.clear();
        }
        known.insert(member.gid(groups))
    });
    all
}
