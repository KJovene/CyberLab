use super::wildcards;
use crate::text::is_white_space;

/// Travail compté pour examiner une commande, en caractères, en plus de son texte.
const ENTRY_COST: u64 = 8;
/// Caractères d'une demande parcourus pour une unité de ce travail, quand un motif à `*` y est cherché.
const CHARACTERS_SEARCHED: u64 = 4;

/// Commandes permises en tant que les mêmes utilisateurs : `(root) NOPASSWD: /usr/bin/id, /usr/bin/cat /var/log/*`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SudoGrant {
    /// `None` : root seulement.
    pub(super) run_as: Option<RunAs>,
    pub(super) entries: Vec<SudoEntry>,
}

/// Une commande d'une règle, permise ou interdite.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SudoEntry {
    pub(super) is_passwordless: bool,
    pub(super) is_negated: bool,
    pub(super) command: String,
}

/// Contenu d'une parenthèse : `(utilisateurs : groupes)`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct RunAs {
    pub(super) users: Vec<String>,
    pub(super) groups: Vec<String>,
}

/// Commande demandée à `sudo`.
pub(super) struct Invocation<'a> {
    name: &'a str,
    /// Arguments séparés par une espace, comme sudo les compare.
    arguments: String,
}

impl<'a> Invocation<'a> {
    /// `None` sans nom de commande.
    pub(super) fn new(argv: &'a [String]) -> Option<Self> {
        let (name, arguments) = argv.split_first()?;
        Some(Self {
            name,
            arguments: arguments.join(" "),
        })
    }
}

impl SudoGrant {
    pub fn entries(&self) -> &[SudoEntry] {
        &self.entries
    }

    /// En tant que qui ces commandes sont permises, comme l'affiche `sudo -l` : `(root)`, `(ALL : ALL)`.
    pub fn run_as_text(&self) -> String {
        let Some(run_as) = &self.run_as else {
            return "(root)".to_owned();
        };
        let users = if run_as.users.is_empty() {
            "root".to_owned()
        } else {
            run_as.users.join(", ")
        };
        if run_as.groups.is_empty() {
            format!("({users})")
        } else {
            format!("({users} : {})", run_as.groups.join(", "))
        }
    }

    pub(super) fn accepts_target(&self, target: &str) -> bool {
        match &self.run_as {
            Some(run_as) if !run_as.users.is_empty() => run_as
                .users
                .iter()
                .any(|user| user == "ALL" || user == target),
            _ => target == "root",
        }
    }

    /// Travail, au plus, pour comparer ces commandes à une demande dont les arguments font `arguments` caractères.
    pub(super) fn matching_work(&self, arguments: u64) -> u64 {
        let users = self.run_as.iter().flat_map(|run_as| &run_as.users);
        let names: u64 = users.map(|name| name.len() as u64 + 1).sum();
        let entries = self.entries.iter();
        let commands: u64 = entries
            .map(|entry| {
                let compared = if entry.command.contains('*') {
                    arguments / CHARACTERS_SEARCHED
                } else {
                    // Un texte tel quel n'est comparé qu'à une demande aussi longue que lui.
                    arguments.min(entry.command.len() as u64)
                };
                ENTRY_COST + entry.command.len() as u64 + compared
            })
            .sum();
        names + commands
    }
}

impl SudoEntry {
    /// Vrai pour une entrée `NOPASSWD`.
    pub fn is_passwordless(&self) -> bool {
        self.is_passwordless
    }

    /// Vrai pour `!commande`, qui interdit ce que d'autres entrées autorisent.
    pub fn is_negated(&self) -> bool {
        self.is_negated
    }

    /// Commande telle qu'écrite, sans `!` : `ALL`, `/usr/bin/cat`, `/usr/bin/cat /var/log/*`.
    pub fn command(&self) -> &str {
        &self.command
    }

    /// L'entrée parle de cette commande : pour la permettre ou, si elle est niée, pour l'interdire.
    pub(super) fn accepts(&self, invocation: &Invocation<'_>) -> bool {
        if self.command == "ALL" {
            return true;
        }
        let mut words = self.command.split(is_white_space).filter(|w| !w.is_empty());
        let program = words.next().and_then(program_name);
        if program != Some(invocation.name) {
            return false;
        }
        let pattern = words.collect::<Vec<_>>().join(" ");
        match pattern.as_str() {
            "" => true,
            "\"\"" => invocation.arguments.is_empty(),
            _ => wildcards::matches(&pattern, &invocation.arguments),
        }
    }
}

/// Nom d'un programme désigné par son chemin ; `/bin` et `/sbin` sont des liens vers `/usr/bin` et `/usr/sbin`.
fn program_name(path: &str) -> Option<&str> {
    ["/usr/bin/", "/usr/sbin/", "/bin/", "/sbin/"]
        .iter()
        .find_map(|directory| path.strip_prefix(directory))
}
