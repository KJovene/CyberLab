use std::collections::BTreeSet;
use std::rc::Rc;

use super::super::options::split_known;
use super::super::{CommandContext, CommandResult};
use super::table::Format;
use crate::limits::{Interruption, cost};
use crate::name_set::NameSet;
use crate::text::{blank_length, is_number, parse_digits};
use crate::world::{Process, UserDatabase};

/// Éléments de toutes les listes d'une commande.
const MAX_LISTED: usize = 4_096;
/// Travail compté pour chaque élément d'une liste, en caractères.
const ITEM_COST: u64 = 2;
/// Travail compté pour chaque élément qui n'y était pas déjà, en plus.
const NEW_ITEM_COST: u64 = 6;
/// Travail compté pour chaque numéro lu et rangé, en caractères.
const NUMBER_COST: u64 = 3;
/// Travail compté pour chaque liste, en caractères.
const LIST_COST: u64 = 24;
/// Travail compté pour chaque processus dont on cherche le propriétaire, en caractères.
const OWNER_COST: u64 = 16;

const ROOT: &str = "root";

/// Processus à montrer, et comment.
#[derive(Default)]
pub(super) struct Selection<'a> {
    pub(super) format: Format,
    /// `-e`, `-A` ou `ax`
    is_all: bool,
    /// `a` : ceux de tous les terminaux.
    has_terminals: bool,
    /// `x` : ceux de l'utilisateur, sans terminal compris.
    has_own: bool,
    users: NameSet<&'a str>,
    pids: BTreeSet<u64>,
    names: NameSet<&'a str>,
    /// Comptes de la machine, lus pour le premier utilisateur de `-u`.
    accounts: Option<Rc<UserDatabase>>,
    /// Propriétaires des processus, cherchés pour le premier utilisateur sans compte.
    owners: Option<BTreeSet<String>>,
}

/// Option suivie d'une liste.
#[derive(Clone, Copy)]
enum List {
    Users,
    Pids,
    Names,
}

impl List {
    fn of_letter(letter: char) -> Option<Self> {
        match letter {
            'u' => Some(Self::Users),
            'p' => Some(Self::Pids),
            'C' => Some(Self::Names),
            _ => None,
        }
    }

    fn missing(self) -> CommandResult {
        refuse(match self {
            Self::Users => "list of user names must follow -u",
            Self::Pids => "list of process IDs must follow -p",
            Self::Names => "list of command names must follow -C",
        })
    }
}

/// Lettres écrites sans tiret.
#[derive(Default)]
struct BsdLetters {
    a: bool,
    u: bool,
    x: bool,
}

impl BsdLetters {
    fn accepts(letter: u8) -> bool {
        matches!(letter, b'a' | b'u' | b'x' | b'w')
    }
}

impl<'a> Selection<'a> {
    /// Lit les arguments. L'erreur intérieure est la réponse à une demande mal formée ou non simulée.
    pub(super) fn read(
        context: &mut CommandContext<'a>,
    ) -> Result<Result<Self, CommandResult>, Interruption> {
        let mut selection = Self::default();
        let mut is_full_format = false;
        let mut letters = BsdLetters::default();
        let mut arguments = context.arguments().iter();
        while let Some(argument) = arguments.next() {
            let unsupported = |option: &str| CommandResult::unsupported_option("ps", option);
            let Some(options) = argument.strip_prefix('-') else {
                let (known, others) = split_known(argument, BsdLetters::accepts);
                context.charge_uncounted(cost::read(known.len()))?;
                if let Some(letter) = others.chars().next() {
                    return Ok(Err(unsupported(&letter.to_string())));
                }
                letters.a |= known.contains('a');
                letters.u |= known.contains('u');
                letters.x |= known.contains('x');
                continue;
            };
            if options.starts_with('-') {
                return Ok(Err(unsupported(argument)));
            }
            let (known, others) = split_known(options, |l| matches!(l, b'e' | b'A' | b'f' | b'w'));
            context.charge_uncounted(cost::read(known.len()))?;
            selection.is_all |= known.contains('e') || known.contains('A');
            is_full_format |= known.contains('f');
            let Some(letter) = others.chars().next() else {
                continue;
            };
            let Some(list) = List::of_letter(letter) else {
                return Ok(Err(unsupported(&format!("-{letter}"))));
            };
            let attached = &others[letter.len_utf8()..];
            let value = if attached.is_empty() {
                arguments.next().map(String::as_str)
            } else {
                Some(attached)
            };
            let Some(value) = value else {
                return Ok(Err(list.missing()));
            };
            if let Err(refusal) = selection.add(list, value, context)? {
                return Ok(Err(refusal));
            }
        }
        selection.is_all |= letters.a && letters.x;
        selection.has_terminals = letters.a;
        selection.has_own = letters.x;
        selection.format = if is_full_format {
            Format::Full
        } else if letters.u {
            Format::User
        } else if letters.a || letters.x {
            Format::Bsd
        } else {
            Format::Short
        };
        Ok(Ok(selection))
    }

    fn add(
        &mut self,
        list: List,
        value: &'a str,
        context: &mut CommandContext<'a>,
    ) -> Result<Result<(), CommandResult>, Interruption> {
        let (items, separators) = split_list(value);
        let known = self.users.len() + self.pids.len() + self.names.len();
        context.charge_uncounted(LIST_COST + cost_of_split(value, items.len(), separators))?;
        if known + items.len() > MAX_LISTED {
            let message =
                format!("ps: (CyberLab) listes de plus de {MAX_LISTED} éléments non simulées");
            return Ok(Err(CommandResult::failure(message, 1)));
        }
        context.charge_uncounted(items.len() as u64 * ITEM_COST)?;
        let work = match list {
            List::Names => keep(&items, &mut self.names),
            List::Pids => {
                for item in &items {
                    if !is_number(item) {
                        return Ok(Err(refuse("process ID list syntax error")));
                    }
                    self.pids.insert(parse_digits(item).unwrap_or(u64::MAX));
                }
                items.len() as u64 * NUMBER_COST
            }
            List::Users => {
                for item in &items {
                    if !self.knows(item, context)? {
                        return Ok(Err(refuse("user name does not exist")));
                    }
                }
                keep(&items, &mut self.users)
            }
        };
        context.charge_uncounted(work)?;
        Ok(Ok(()))
    }

    /// Vrai si `-u` accepte ce nom : celui d'un compte de la machine, du propriétaire d'un processus, ou root.
    fn knows(
        &mut self,
        name: &str,
        context: &mut CommandContext<'_>,
    ) -> Result<bool, Interruption> {
        let accounts = match &self.accounts {
            Some(accounts) => accounts,
            None => self.accounts.insert(context.read_accounts()?.users),
        };
        if name == ROOT || accounts.find_user(name).is_some() {
            return Ok(true);
        }
        let owners = match &self.owners {
            Some(owners) => owners,
            None => self.owners.insert(owners(context)?),
        };
        Ok(owners.contains(name))
    }

    /// `user` et `terminal` : ceux de la commande.
    pub(super) fn includes(&self, process: &Process, user: &str, terminal: &str) -> bool {
        let has_lists = !(self.users.is_empty() && self.pids.is_empty() && self.names.is_empty());
        let is_own = process.user() == user;
        self.is_all
            || (has_lists && self.lists(process))
            || (self.has_terminals && process.terminal().is_some())
            || (self.has_own && is_own)
            || (!has_lists
                && !self.has_terminals
                && !self.has_own
                && is_own
                && process.terminal() == Some(terminal))
    }

    fn lists(&self, process: &Process) -> bool {
        self.users.contains(process.user())
            || self.pids.contains(&u64::from(process.pid().get()))
            || (!self.names.is_empty() && self.names.contains(&process.short_name()))
    }
}

fn owners(context: &mut CommandContext<'_>) -> Result<BTreeSet<String>, Interruption> {
    let count = context.host().processes().list().len();
    context.charge_uncounted(count as u64 * OWNER_COST)?;
    let processes = context.host().processes().list().iter();
    Ok(processes.map(|process| process.user().to_owned()).collect())
}

/// Refus de procps pour une liste absente ou fausse.
fn refuse(what: &str) -> CommandResult {
    let message = format!(
        "error: {what}\n\nUsage:\n ps [options]\n\n Try 'ps --help <simple|list|output|threads|misc|all>'\n  or 'ps --help <s|l|o|t|m|a>'\n for additional help text.\n\nFor more details see ps(1)."
    );
    CommandResult::failure(message, 1)
}

/// Travail de couper une liste.
fn cost_of_split(value: &str, items: usize, separators: usize) -> u64 {
    cost::searched((7 * value.len() + 8 * separators + 24 * items) / 4)
}

/// Garde les éléments d'une liste, et rend le travail fait : chacun est lu, puis cherché parmi ceux déjà gardés.
fn keep<'a>(items: &[&'a str], kept: &mut NameSet<&'a str>) -> u64 {
    let before = kept.len();
    for item in items {
        kept.insert(item);
    }
    let read: usize = items.iter().map(|item| item.len()).sum();
    let compared = kept.len().checked_ilog2().unwrap_or(0);
    let added = kept.len() - before;
    cost::searched(read)
        + (items.len() as u64 * u64::from(compared)) / 3
        + added as u64 * NEW_ITEM_COST
}

/// Longueur du séparateur qu'un octet commence ou finit : aucune pour presque tous, inconnue s'il peut commencer un blanc
/// de plusieurs octets.
const SEPARATORS: [Option<usize>; 256] = {
    let mut lengths = [Some(0); 256];
    let mut byte = 0;
    while byte < lengths.len() {
        lengths[byte] = match byte as u8 {
            b',' | b' ' | b'\t'..=b'\r' => Some(1),
            0xc2 | 0xe1..=0xe3 | 0xef => None,
            _ => Some(0),
        };
        byte += 1;
    }
    lengths
};

/// Éléments d'une liste, entre des virgules ou des blancs, et le nombre de ces séparateurs.
fn split_list(value: &str) -> (Vec<&str>, usize) {
    let (mut items, mut separators) = (Vec::new(), 0);
    let (mut start, mut read) = (0, 0);
    let bytes = value.as_bytes();
    while read < bytes.len() {
        let length = match SEPARATORS[usize::from(bytes[read])] {
            Some(length) => length,
            None => blank_length(&bytes[read..]),
        };
        if length > 0 {
            separators += 1;
            if start < read {
                items.push(&value[start..read]);
            }
            start = read + length;
        }
        read += length.max(1);
    }
    if start < read {
        items.push(&value[start..]);
    }
    (items, separators)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::is_white_space;

    #[test]
    fn une_liste_se_coupe_aux_virgules_et_aux_blancs() {
        let long = "a,,é b\t\u{a0}c\u{feff}\u{85}d\u{1c}e,\u{2003}🔑\n";
        for (start, _) in long.char_indices() {
            for value in [&long[start..], &long[..start]] {
                let is_separator = |c: char| c == ',' || is_white_space(c);
                let expected: Vec<&str> = value
                    .split(is_separator)
                    .filter(|item| !item.is_empty())
                    .collect();
                let separators = value.chars().filter(|c| is_separator(*c)).count();
                assert_eq!(split_list(value), (expected, separators), "{value:?}");
            }
        }
    }
}
