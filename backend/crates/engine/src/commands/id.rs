//! `id` : numéros et groupes d'un utilisateur.

use super::options::split_known;
use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};
use crate::vfs::Credentials;
use crate::world::UserDatabase;

/// Travail compté pour chaque groupe montré, en caractères, en plus de son texte.
const GROUP_COST: u64 = 16;

static MANUAL: Manual = Manual {
    synopsis: &["id [-u|-g|-G] [-n] [utilisateur]"],
    description: &[
        "id affiche ton numéro d'utilisateur (uid), ton groupe principal (gid) et tous tes groupes. L'uid 0 est celui de root, l'administrateur. Être dans le groupe sudo permet souvent de lancer des commandes en root.",
    ],
    options: &[
        ("-u", "seulement l'uid."),
        ("-g", "seulement le gid du groupe principal."),
        ("-G", "tous les numéros de groupes."),
        ("-n", "avec -u, -g ou -G : les noms au lieu des numéros."),
    ],
    examples: &[
        ("id", "uid, gid et groupes, avec leurs noms."),
        ("id -un", "seulement ton nom."),
        ("id admin", "l'identité d'un autre compte."),
    ],
    not_simulated: Some("-r, -z, -Z (SELinux)."),
    see_also: &["whoami", "groups", "sudo"],
};

pub(super) struct Id;

impl Command for Id {
    fn name(&self) -> &'static str {
        "id"
    }

    fn summary(&self) -> &'static str {
        "Affiche ton identité (uid, gid, groupes)."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let mut letters_read = 0;
        let request = Request::read(context.arguments(), &mut letters_read);
        context.charge_uncounted(3 * cost::read(letters_read) / 5)?;
        let request = match request {
            Ok(request) => request,
            Err(refusal) => return Ok(refusal),
        };
        let identity = match request.user {
            Some(name) => {
                let accounts = context.read_accounts()?;
                match context.find_credentials(name, &accounts)? {
                    Some(identity) => identity,
                    None => {
                        let message = format!("id: '{name}': no such user");
                        return Ok(CommandResult::failure(message, 1));
                    }
                }
            }
            None => context.credentials().clone(),
        };
        // Un numéro montré tel quel n'est pas cherché.
        let searches = request.searches(&identity);
        let users = if searches > 0 {
            let accounts = context.read_accounts()?;
            context.count_rereads(&accounts, searches - 1);
            Some(accounts.users)
        } else {
            None
        };
        context.charge_uncounted(identity.groups().len() as u64 * GROUP_COST)?;
        let text = request.describe(&identity, users.as_deref());
        context.charge_uncounted(text.len() as u64)?;
        Ok(CommandResult::success(format!("{text}\n")))
    }
}

/// Ce qu'il faut montrer.
#[derive(Clone, Copy)]
enum Part {
    /// `-u`
    User,
    /// `-g`
    Group,
    /// `-G`
    Groups,
}

impl Part {
    fn of_letter(letter: u8) -> Option<Self> {
        match letter {
            b'u' => Some(Self::User),
            b'g' => Some(Self::Group),
            b'G' => Some(Self::Groups),
            _ => None,
        }
    }
}

/// Lettre d'une option de `id`.
fn is_option(letter: u8) -> bool {
    letter == b'n' || Part::of_letter(letter).is_some()
}

struct Request<'a> {
    /// Tout, si rien n'est demandé.
    part: Option<Part>,
    /// `-n` : les noms au lieu des numéros.
    shows_names: bool,
    /// Un autre utilisateur que soi.
    user: Option<&'a str>,
}

impl<'a> Request<'a> {
    /// `letters_read` : augmenté des lettres d'options lues, même si la demande est refusée.
    fn read(arguments: &'a [String], letters_read: &mut usize) -> Result<Self, CommandResult> {
        let mut request = Self {
            part: None,
            shows_names: false,
            user: None,
        };
        for argument in arguments {
            match (request.user, argument.strip_prefix('-')) {
                (None, Some(letters)) if !letters.is_empty() => {
                    let (known, others) = split_known(letters, is_option);
                    *letters_read += known.len();
                    if let Some(letter) = others.chars().next() {
                        let option = format!("-{letter}");
                        return Err(CommandResult::unsupported_option("id", &option));
                    }
                    request.shows_names |= known.contains('n');
                    // La dernière partie demandée l'emporte.
                    let part = known
                        .as_bytes()
                        .iter()
                        .rev()
                        .find_map(|letter| Part::of_letter(*letter));
                    request.part = part.or(request.part);
                }
                (None, _) => request.user = Some(argument),
                (Some(_), _) => {
                    let message = format!(
                        "id: extra operand '{argument}'\nTry 'id --help' for more information."
                    );
                    return Err(CommandResult::failure(message, 1));
                }
            }
        }
        if request.shows_names && request.part.is_none() {
            let message = "id: cannot print only names or real IDs in default format";
            return Err(CommandResult::failure(message, 1));
        }
        Ok(request)
    }

    /// Noms à chercher dans les comptes de la machine.
    fn searches(&self, identity: &Credentials) -> u64 {
        let groups = groups_of(identity).count() as u64;
        match self.part {
            None => 2 + groups,
            Some(_) if !self.shows_names => 0,
            Some(Part::User | Part::Group) => 1,
            Some(Part::Groups) => groups,
        }
    }

    /// `users` : les comptes de la machine, s'il y a des noms à chercher.
    fn describe(&self, identity: &Credentials, users: Option<&UserDatabase>) -> String {
        let user = |uid: u32| users.map_or_else(|| uid.to_string(), |users| users.user_name(uid));
        let group = |gid: u32| users.map_or_else(|| gid.to_string(), |users| users.group_name(gid));
        match self.part {
            Some(Part::User) => user(identity.uid()),
            Some(Part::Group) => group(identity.gid()),
            Some(Part::Groups) => groups_of(identity).map(group).collect::<Vec<_>>().join(" "),
            None => {
                let labelled = |gid: u32| labelled(gid, &group(gid));
                let groups: Vec<String> = groups_of(identity).map(labelled).collect();
                format!(
                    "uid={} gid={} groups={}",
                    self::labelled(identity.uid(), &user(identity.uid())),
                    labelled(identity.gid()),
                    groups.join(",")
                )
            }
        }
    }
}

/// Le groupe principal, puis les autres.
fn groups_of(identity: &Credentials) -> impl Iterator<Item = u32> {
    let main = identity.gid();
    let others = identity.groups().iter().copied();
    std::iter::once(main).chain(others.filter(move |gid| *gid != main))
}

/// `1000(recrue)` ; le numéro seul s'il n'a pas de nom.
fn labelled(id: u32, name: &str) -> String {
    if name == id.to_string() {
        name.to_owned()
    } else {
        format!("{id}({name})")
    }
}
