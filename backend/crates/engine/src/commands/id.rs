//! `id` : numéros et groupes d'un utilisateur.

use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;
use crate::vfs::Credentials;
use crate::world::UserDatabase;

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
        let request = match Request::read(context.arguments()) {
            Ok(request) => request,
            Err(refusal) => return Ok(refusal),
        };
        let users = context.host().users();
        let identity = match request.user {
            Some(name) => users.credentials_of(name),
            None => Some(context.credentials().clone()),
        };
        Ok(match identity {
            Some(identity) => {
                CommandResult::success(format!("{}\n", request.describe(&identity, &users)))
            }
            None => {
                let name = request.user.unwrap_or_default();
                CommandResult::failure(format!("id: '{name}': no such user"), 1)
            }
        })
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

struct Request<'a> {
    /// Tout, si rien n'est demandé.
    part: Option<Part>,
    /// `-n` : les noms au lieu des numéros.
    shows_names: bool,
    /// Un autre utilisateur que soi.
    user: Option<&'a str>,
}

impl<'a> Request<'a> {
    fn read(arguments: &'a [String]) -> Result<Self, CommandResult> {
        let mut request = Self {
            part: None,
            shows_names: false,
            user: None,
        };
        for argument in arguments {
            match (request.user, argument.strip_prefix('-')) {
                (None, Some(letters)) if !letters.is_empty() => {
                    for letter in letters.chars() {
                        match letter {
                            'u' => request.part = Some(Part::User),
                            'g' => request.part = Some(Part::Group),
                            'G' => request.part = Some(Part::Groups),
                            'n' => request.shows_names = true,
                            _ => {
                                let option = format!("-{letter}");
                                return Err(CommandResult::unsupported_option("id", &option));
                            }
                        }
                    }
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

    fn describe(&self, identity: &Credentials, users: &UserDatabase) -> String {
        let main_group = identity.gid();
        let others = identity.groups().iter().copied();
        let groups = std::iter::once(main_group).chain(others.filter(|gid| *gid != main_group));
        let group = |gid: u32| {
            if self.shows_names {
                users.group_name(gid)
            } else {
                gid.to_string()
            }
        };
        match self.part {
            Some(Part::User) if self.shows_names => users.user_name(identity.uid()),
            Some(Part::User) => identity.uid().to_string(),
            Some(Part::Group) => group(main_group),
            Some(Part::Groups) => groups.map(group).collect::<Vec<_>>().join(" "),
            None => {
                let labelled = |gid: u32| labelled(gid, &users.group_name(gid));
                let groups: Vec<String> = groups.map(labelled).collect();
                format!(
                    "uid={} gid={} groups={}",
                    self::labelled(identity.uid(), &users.user_name(identity.uid())),
                    labelled(main_group),
                    groups.join(",")
                )
            }
        }
    }
}

/// `1000(recrue)` ; le numéro seul s'il n'a pas de nom.
fn labelled(id: u32, name: &str) -> String {
    if name == id.to_string() {
        name.to_owned()
    } else {
        format!("{id}({name})")
    }
}
