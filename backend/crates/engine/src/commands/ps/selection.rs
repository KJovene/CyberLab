use std::collections::BTreeSet;
use std::rc::Rc;

use super::super::{CommandContext, CommandResult};
use super::table::Format;
use crate::limits::Interruption;
use crate::text::{is_number, is_white_space, parse_digits};
use crate::world::{Process, UserDatabase};

/// Éléments de toutes les listes d'une commande.
const MAX_LISTED: usize = 4_096;
/// Travail compté pour chaque élément d'une liste, et chaque processus dont on cherche le propriétaire, en caractères.
const ITEM_COST: u64 = 16;
/// Travail compté pour chaque caractère d'une liste, découpée puis lue.
const LIST_CHARACTER_COST: u64 = 4;

const ROOT: &str = "root";

/// Processus à montrer, et comment.
#[derive(Default)]
pub(super) struct Selection {
    pub(super) format: Format,
    /// `-e`, `-A` ou `ax`
    is_all: bool,
    /// `a` : ceux de tous les terminaux.
    has_terminals: bool,
    /// `x` : ceux de l'utilisateur, sans terminal compris.
    has_own: bool,
    users: BTreeSet<String>,
    pids: BTreeSet<u64>,
    names: BTreeSet<String>,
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

impl Selection {
    /// Lit les arguments. L'erreur intérieure est la réponse à une demande mal formée ou non simulée.
    pub(super) fn read(
        context: &mut CommandContext<'_>,
    ) -> Result<Result<Self, CommandResult>, Interruption> {
        let mut selection = Self::default();
        let mut is_full_format = false;
        let mut letters = BsdLetters::default();
        let mut arguments = context.arguments().iter();
        while let Some(argument) = arguments.next() {
            let unsupported = |option: &str| CommandResult::unsupported_option("ps", option);
            let Some(options) = argument.strip_prefix('-') else {
                for letter in argument.chars() {
                    match letter {
                        'a' => letters.a = true,
                        'u' => letters.u = true,
                        'x' => letters.x = true,
                        'w' => {}
                        _ => return Ok(Err(unsupported(&letter.to_string()))),
                    }
                }
                continue;
            };
            if options.starts_with('-') {
                return Ok(Err(unsupported(argument)));
            }
            for (index, letter) in options.char_indices() {
                match letter {
                    'e' | 'A' => selection.is_all = true,
                    'f' => is_full_format = true,
                    'w' => {}
                    _ => {
                        let Some(list) = List::of_letter(letter) else {
                            return Ok(Err(unsupported(&format!("-{letter}"))));
                        };
                        let attached = &options[index + 1..];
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
                        break;
                    }
                }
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
        value: &str,
        context: &mut CommandContext<'_>,
    ) -> Result<Result<(), CommandResult>, Interruption> {
        let items = value.split(|c| c == ',' || is_white_space(c));
        let items: Vec<&str> = items.filter(|item| !item.is_empty()).collect();
        let known = self.users.len() + self.pids.len() + self.names.len();
        let characters = value.len() as u64 * LIST_CHARACTER_COST;
        context.charge_uncounted(items.len() as u64 * ITEM_COST + characters)?;
        if known + items.len() > MAX_LISTED {
            let message =
                format!("ps: (CyberLab) listes de plus de {MAX_LISTED} éléments non simulées");
            return Ok(Err(CommandResult::failure(message, 1)));
        }
        let items = items.into_iter();
        match list {
            List::Names => self.names.extend(items.map(str::to_owned)),
            List::Pids => {
                for item in items {
                    if !is_number(item) {
                        return Ok(Err(refuse("process ID list syntax error")));
                    }
                    self.pids.insert(parse_digits(item).unwrap_or(u64::MAX));
                }
            }
            List::Users => {
                for item in items {
                    if !self.knows(item, context)? {
                        return Ok(Err(refuse("user name does not exist")));
                    }
                    self.users.insert(item.to_owned());
                }
            }
        }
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
    context.charge_uncounted(count as u64 * ITEM_COST)?;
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
