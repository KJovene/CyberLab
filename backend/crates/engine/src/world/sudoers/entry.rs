use std::rc::Rc;

use crate::text::is_white_space;

/// Une commande d'une règle : `(root) NOPASSWD: /usr/bin/cat /var/log/*`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SudoEntry {
    /// `None` : root seulement. Partagé par toutes les entrées qui suivent la même parenthèse.
    pub(super) run_as: Option<Rc<RunAs>>,
    pub(super) is_passwordless: bool,
    pub(super) is_negated: bool,
    pub(super) command: String,
}

/// Contenu d'une parenthèse : `(utilisateurs : groupes)`.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct RunAs {
    pub(super) users: Vec<String>,
    pub(super) groups: Vec<String>,
}

/// Commande demandée à `sudo`.
pub(super) struct Invocation<'a> {
    name: &'a str,
    /// Arguments séparés par une espace, comme sudo les compare.
    arguments: String,
    target: &'a str,
}

impl<'a> Invocation<'a> {
    /// `None` sans nom de commande.
    pub(super) fn new(argv: &'a [String], target: &'a str) -> Option<Self> {
        let (name, arguments) = argv.split_first()?;
        Some(Self {
            name,
            arguments: arguments.join(" "),
            target,
        })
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

    /// En tant que qui elle est permise, comme l'affiche `sudo -l` : `(root)`, `(ALL : ALL)`.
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

    /// L'entrée parle de cette commande : pour la permettre ou, si elle est niée, pour l'interdire.
    pub(super) fn matches(&self, invocation: &Invocation<'_>) -> bool {
        self.accepts_target(invocation.target) && self.accepts_command(invocation)
    }

    fn accepts_target(&self, target: &str) -> bool {
        match &self.run_as {
            Some(run_as) if !run_as.users.is_empty() => run_as
                .users
                .iter()
                .any(|user| user == "ALL" || user == target),
            _ => target == "root",
        }
    }

    fn accepts_command(&self, invocation: &Invocation<'_>) -> bool {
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
            _ => matches_wildcards(pattern.as_bytes(), invocation.arguments.as_bytes()),
        }
    }
}

/// Nom d'un programme désigné par son chemin ; `/bin` et `/sbin` sont des liens vers `/usr/bin` et `/usr/sbin`.
fn program_name(path: &str) -> Option<&str> {
    ["/usr/bin/", "/usr/sbin/", "/bin/", "/sbin/"]
        .iter()
        .find_map(|directory| path.strip_prefix(directory))
}

/// Compare un texte à un motif où `*` vaut n'importe quelle suite de caractères. Au pire, le temps est le produit des
/// deux longueurs.
fn matches_wildcards(pattern: &[u8], text: &[u8]) -> bool {
    let (mut p, mut t) = (0, 0);
    // Dernière étoile rencontrée, et où reprendre le texte si la suite ne convient pas.
    let mut retry: Option<(usize, usize)> = None;
    while t < text.len() {
        if pattern.get(p) == Some(&b'*') {
            retry = Some((p, t));
            p += 1;
        } else if pattern.get(p) == Some(&text[t]) {
            p += 1;
            t += 1;
        } else if let Some((star, start)) = retry {
            retry = Some((star, start + 1));
            p = star + 1;
            t = start + 1;
        } else {
            return false;
        }
    }
    pattern[p..].iter().all(|byte| *byte == b'*')
}
