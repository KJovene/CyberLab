use super::super::bash::indirect_script;
use super::super::programs::is_shell_only;
use super::super::{CommandContext, CommandResult, program_at};
use super::request::{Request, ShellKind};
use crate::events::{GameEvent, SwitchCommand};
use crate::limits::Interruption;
use crate::shell::NewShell;
use crate::vfs::Credentials;
use crate::world::{SudoGrant, SudoRule, Sudoers};

/// Travail compté pour chaque caractère de `sudo -l` : ses règles sont copiées morceau par morceau.
const LISTING_COST: u64 = 4;

/// Ce que `/etc/sudoers` décide d'une demande. Tout est lu à ce moment-là : le mot de passe, tapé plus tard, n'y change
/// rien.
pub(super) struct Ruling {
    action: Action,
    target: Credentials,
    /// Commande demandée, avec le nom du programme désigné par un chemin ; `bash` pour un shell.
    argv: Vec<String>,
    /// Une règle NOPASSWD dispense du mot de passe.
    pub(super) is_passwordless: bool,
    /// L'utilisateur a au moins une règle : son mot de passe est retenu.
    pub(super) has_rules: bool,
    /// Règles écartées sans danger, annoncées avant toute réponse ; vide le plus souvent.
    pub(super) warning: String,
}

enum Action {
    Refuse(String),
    ShowRules(String),
    OpenShell { is_login: bool, launcher: String },
    RunCommand,
}

impl Ruling {
    /// Lit les règles et décide. L'erreur intérieure est la réponse à une demande que rien ne peut satisfaire.
    pub(super) fn of(
        request: &Request<'_>,
        context: &mut CommandContext<'_>,
    ) -> Result<Result<Self, CommandResult>, Interruption> {
        let users = context.read_users()?;
        let Some(target) = users.credentials_of(request.target) else {
            let message = format!("sudo: unknown user {}", request.target);
            return Ok(Err(CommandResult::failure(message, 1)));
        };
        let steps = context.files().steps();
        let argv = argv_of(request, context);
        let mut reading = 0;
        let mut charge = |characters| reading += characters;
        let sudoers = Sudoers::read(context.host(), context.credentials(), &mut charge);
        context.charge_uncounted(reading)?;
        context.charge_walk(steps)?;
        let mut charge = |characters| context.charge_uncounted(characters);
        let entry = sudoers.allows(&argv, request.target, &mut charge)?;

        let warning = messages(&sudoers.ignored(), "règle non simulée, écartée", "");
        let refusal = " : sudo refusé par prudence";
        let blockers = messages(&sudoers.blockers(), "règle non simulée", refusal);
        // Chaque message cite le chemin de son fichier, qui peut être long.
        context.charge_uncounted((warning.len() + blockers.len()) as u64)?;
        if !blockers.is_empty() {
            let answer = CommandResult::failure(blockers, 1);
            return Ok(Err(answer.after_error(&warning)));
        }
        let is_passwordless = if request.lists_rules {
            let grants = sudoers.rules().iter().flat_map(SudoRule::grants);
            let mut entries = grants.flat_map(SudoGrant::entries);
            entries.any(|entry| entry.is_passwordless())
        } else {
            entry.is_some_and(|entry| entry.is_passwordless())
        };
        let action = decide(request, &sudoers, entry.is_some(), &argv, context);
        if let Action::ShowRules(text) = &action {
            context.charge_uncounted(text.len() as u64 * LISTING_COST)?;
        }
        Ok(Ok(Self {
            action,
            target,
            argv,
            is_passwordless,
            has_rules: !sudoers.rules().is_empty(),
            warning,
        }))
    }

    /// Ligne à taper seule pour refaire cette demande.
    pub(super) fn example(&self) -> String {
        let command = self.argv.join(" ");
        let shown = if command.is_empty() { "-l" } else { &command };
        format!("sudo {shown}")
    }

    /// Fait ce qui est décidé, pour un utilisateur authentifié.
    pub(super) fn carry_out(
        self,
        context: &mut CommandContext<'_>,
    ) -> Result<CommandResult, Interruption> {
        match self.action {
            Action::Refuse(message) => Ok(CommandResult::failure(message, 1)),
            Action::ShowRules(text) => Ok(CommandResult::success(text)),
            Action::OpenShell { is_login, launcher } => {
                announce(&self.target, context);
                // L'avertissement d'un dossier personnel absent n'est montré que par `su`.
                context.switch_user(NewShell {
                    user: self.target,
                    is_login_shell: is_login,
                    launcher,
                })?;
                Ok(CommandResult::success(""))
            }
            Action::RunCommand => run(self.target, &self.argv, context),
        }
    }
}

fn argv_of(request: &Request<'_>, context: &CommandContext<'_>) -> Vec<String> {
    if request.shell.is_some() {
        return vec!["bash".to_owned()];
    }
    let mut argv = request.command.to_vec();
    if let Some(name) = argv.first_mut()
        && name.contains('/')
        && !name.ends_with('/')
    {
        let path = context.resolve(name);
        if let Some(program) = program_at(&path, context.registry(), context.files()) {
            *name = program.to_owned();
        }
    }
    argv
}

/// Une ligne par règle écartée.
fn messages(rules: &[String], what: &str, consequence: &str) -> String {
    let message = |rule: &String| format!("sudo: (CyberLab) {what} ({rule}){consequence}");
    rules.iter().map(message).collect::<Vec<_>>().join("\n")
}

fn decide(
    request: &Request<'_>,
    sudoers: &Sudoers,
    is_allowed: bool,
    argv: &[String],
    context: &CommandContext<'_>,
) -> Action {
    let user = context.credentials().user();
    let hostname = context.host().hostname();
    let host = hostname.split('.').next().unwrap_or(hostname);
    if sudoers.rules().is_empty() && !context.credentials().is_root() {
        return Action::Refuse(if request.lists_rules {
            format!("Sorry, user {user} may not run sudo on {host}.")
        } else {
            format!("{user} is not in the sudoers file.")
        });
    }
    if request.lists_rules {
        return Action::ShowRules(listing(sudoers, user, host));
    }
    if !is_allowed {
        let program = if request.shell.is_some() {
            "/bin/bash".to_owned()
        } else {
            format!("/usr/bin/{}", argv.join(" "))
        };
        let target = request.target;
        return Action::Refuse(format!(
            "Sorry, user {user} is not allowed to execute '{program}' as {target} on {host}."
        ));
    }
    match request.shell {
        Some(kind) => Action::OpenShell {
            is_login: kind == ShellKind::Login,
            launcher: format!("sudo {}", context.arguments().join(" ")),
        },
        None => Action::RunCommand,
    }
}

/// Réponse à `sudo -l`.
fn listing(sudoers: &Sudoers, user: &str, host: &str) -> String {
    let mut text = String::new();
    if !sudoers.defaults().is_empty() {
        let options = sudoers.defaults().join(", ");
        text = format!("Matching Defaults entries for {user} on {host}:\n    {options}\n\n");
    }
    text.push_str(&format!(
        "User {user} may run the following commands on {host}:\n"
    ));
    for rule in sudoers.rules() {
        list_rule(rule, &mut text);
    }
    text
}

/// Une ligne par changement de parenthèse, et `NOPASSWD:` ou `PASSWD:` là où l'étiquette change.
fn list_rule(rule: &SudoRule, text: &mut String) {
    let mut previous: Option<String> = None;
    let mut is_passwordless = false;
    for grant in rule.grants() {
        let run_as = grant.run_as_text();
        // Le texte peut être long : il n'est comparé qu'une fois.
        let mut is_new_line = previous.as_ref() != Some(&run_as);
        for entry in grant.entries() {
            if is_new_line {
                let end = if previous.is_some() { "\n" } else { "" };
                text.push_str(&format!("{end}    {run_as} "));
                previous = Some(run_as.clone());
                is_passwordless = false;
                is_new_line = false;
            } else {
                text.push_str(", ");
            }
            if entry.is_passwordless() != is_passwordless {
                is_passwordless = entry.is_passwordless();
                text.push_str(if is_passwordless {
                    "NOPASSWD: "
                } else {
                    "PASSWD: "
                });
            }
            text.push_str(if entry.is_negated() { "!" } else { "" });
            text.push_str(entry.command());
        }
    }
    if previous.is_some() {
        text.push('\n');
    }
}

/// Lance une commande permise, avec l'identité de `target`.
fn run(
    target: Credentials,
    argv: &[String],
    context: &mut CommandContext<'_>,
) -> Result<CommandResult, Interruption> {
    let Some((name, arguments)) = argv.split_first() else {
        return Ok(CommandResult::success(""));
    };
    let not_found = || CommandResult::failure(format!("sudo: {name}: command not found"), 1);
    if is_shell_only(name) {
        return Ok(not_found());
    }
    let opens_shell = |command: &dyn super::Command| command.opens_shell(arguments);
    let command = context.registry().get(name);
    let opens_shell = command.is_some_and(opens_shell);
    // `sudo sudo -i` : c'est au premier sudo d'ouvrir le shell.
    let is_alone = context.is_alone_on_line() && !(name == "sudo" && opens_shell);
    // Une commande qui refusera d'ouvrir son shell ne démarre pas : l'identité ne change pas.
    if command.is_some() && (is_alone || !opens_shell) {
        announce(&target, context);
    }
    Ok(
        match context.run_command_as(target, name, arguments, is_alone)? {
            Some(result) => result,
            None if name.contains('/') => indirect_script(&argv.join(" ")),
            None => not_found(),
        },
    )
}

fn announce(target: &Credentials, context: &mut CommandContext<'_>) {
    context.emit(GameEvent::UserSwitched {
        host: context.host().ip().to_owned(),
        from: context.credentials().user().to_owned(),
        to: target.user().to_owned(),
        via: SwitchCommand::Sudo,
    });
}
