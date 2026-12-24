//! `su` : ouvre un shell sous l'identité d'un autre utilisateur.

use super::{Command, CommandContext, CommandResult, Manual};
use crate::events::{GameEvent, SwitchCommand};
use crate::limits::Interruption;
use crate::shell::{Mode, NewShell, Reply};

#[cfg(test)]
mod tests;

static MANUAL: Manual = Manual {
    synopsis: &["su [-] [utilisateur]"],
    description: &[
        "su ouvre un shell sous l'identité d'un autre utilisateur (root par défaut) : il demande le mot de passe de ce compte. Rien ne s'affiche pendant que tu tapes le mot de passe, c'est normal. Un mauvais mot de passe donne « su: Authentication failure ».",
        "L'invite change (# pour root) ; exit referme ce shell et te rend ton identité. su se tape seul sur sa ligne.",
    ],
    options: &[(
        "-",
        "shell de connexion : dossier personnel et variables du compte (aussi -l, --login).",
    )],
    examples: &[
        (
            "su admin",
            "devient admin, en restant dans le même dossier.",
        ),
        ("su - admin", "devient admin, dans son dossier personnel."),
        (
            "sudo su",
            "devient root avec ton propre mot de passe, si sudo te l'autorise.",
        ),
    ],
    not_simulated: Some("-c commande, -s shell, -p."),
    see_also: &["sudo", "exit", "whoami"],
};

pub(super) struct Su;

impl Command for Su {
    fn name(&self) -> &'static str {
        "su"
    }

    fn summary(&self) -> &'static str {
        "Ouvre un shell sous l'identité d'un autre utilisateur (mot de passe demandé)."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn opens_shell(&self, _arguments: &[String]) -> bool {
        true
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        context.charge_arguments()?;
        let (is_login_shell, name) = match read_arguments(context.arguments()) {
            Ok(request) => request,
            Err(refusal) => return Ok(refusal),
        };
        if !context.is_alone_on_line() {
            return Ok(CommandResult::not_alone_on_line("su", "su admin"));
        }
        let accounts = context.read_accounts()?;
        let Some(user) = context.find_credentials(name, &accounts)? else {
            let message = format!(
                "su: user {name} does not exist or the user entry does not contain all the required fields"
            );
            return Ok(CommandResult::failure(message, 1));
        };
        let command = ["su".to_owned()];
        let new = NewShell {
            user,
            is_login_shell,
            launcher: [&command, context.arguments()].concat().join(" "),
        };
        if context.credentials().is_root() {
            return switch(new, context);
        }
        context.read_lines(Box::new(PasswordPrompt { new }));
        Ok(CommandResult::success(""))
    }
}

/// `-` demande un shell de connexion ; le premier autre mot est le nom de l'utilisateur, root sans lui.
fn read_arguments(arguments: &[String]) -> Result<(bool, &str), CommandResult> {
    let is_login = |argument: &&String| matches!(argument.as_str(), "-" | "-l" | "--login");
    let options = arguments.iter().take_while(is_login).count();
    match &arguments[options..] {
        [option, ..] if option.starts_with('-') => {
            Err(CommandResult::unsupported_option("su", option))
        }
        [] => Ok((options > 0, "root")),
        [name] => Ok((options > 0, name)),
        [name, argument, ..] => {
            let message = format!(
                "(CyberLab) les arguments passés au shell (« su {name} {argument} ») ne sont pas simulés : tape « su {name} », puis la commande."
            );
            Err(CommandResult::failure(message, 2))
        }
    }
}

fn switch(new: NewShell, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
    context.emit(GameEvent::UserSwitched {
        host: context.host().ip().to_owned(),
        from: context.credentials().user().to_owned(),
        to: new.user.user().to_owned(),
        via: SwitchCommand::Su,
    });
    let warning = context.switch_user(new)?;
    Ok(CommandResult::failure(warning, 0))
}

/// Attend le mot de passe du compte dont le shell doit s'ouvrir.
#[derive(Clone)]
struct PasswordPrompt {
    new: NewShell,
}

impl Mode for PasswordPrompt {
    fn prompt(&self) -> String {
        "Password: ".to_owned()
    }

    fn is_masked(&self) -> bool {
        true
    }

    fn copy(&self) -> Box<dyn Mode> {
        Box::new(self.clone())
    }

    fn handle(
        self: Box<Self>,
        line: &str,
        context: &mut CommandContext<'_>,
    ) -> Result<Reply, Interruption> {
        let result = if context.host().password_of(self.new.user.user()) == Some(line) {
            switch(self.new, context)?
        } else {
            CommandResult::failure("su: Authentication failure", 1)
        };
        Ok(Reply::Finished(result))
    }
}
