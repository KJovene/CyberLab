//! `sudo` : lance une commande, ou ouvre un shell, avec les droits d'un autre utilisateur.
//!
//! La demande est lue (`request`), puis confrontée aux règles de `/etc/sudoers` (`ruling`). Ce qui en sort est exécuté
//! aussitôt, ou après le mot de passe (`password`).

mod password;
mod request;
mod ruling;
#[cfg(test)]
mod tests;

use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};
use password::PasswordPrompt;
use request::Request;
use ruling::Ruling;

static MANUAL: Manual = Manual {
    synopsis: &[
        "sudo [-u utilisateur] commande [argument...]",
        "sudo -l | -i | -s | -k",
    ],
    description: &[
        "sudo lance une commande avec les droits de root (ou d'un autre compte), si /etc/sudoers te l'autorise. Il demande ton propre mot de passe (pas celui de root), puis s'en souvient 15 minutes. Une règle NOPASSWD dispense du mot de passe pour les commandes qu'elle liste.",
        "Si tu n'es pas dans /etc/sudoers, sudo répond « recrue is not in the sudoers file. » Quand le mot de passe est demandé, ou pour ouvrir un shell (-i, -s), tape sudo seul sur sa ligne (sans ;, &&, | ni >). Les commandes internes du shell (cd, export…) ne passent pas par sudo.",
    ],
    options: &[
        (
            "-u nom",
            "lance la commande en tant que cet utilisateur au lieu de root.",
        ),
        ("-l", "liste ce que tu as le droit de lancer avec sudo."),
        (
            "-i",
            "ouvre un shell de connexion root (exit pour revenir).",
        ),
        ("-s", "ouvre un shell root en restant dans le même dossier."),
        ("-k", "oublie le mot de passe : il sera redemandé."),
    ],
    examples: &[
        (
            "sudo -l",
            "ce que sudo te permet : la première chose à vérifier.",
        ),
        ("sudo cat /etc/shadow", "lit un fichier réservé à root."),
        ("sudo -u admin id", "lance id en tant qu'admin."),
        ("sudo -i", "ouvre un shell root."),
    ],
    not_simulated: Some("-e (sudoedit), -b, -E, -H, -n, -v, -g, les options longues."),
    see_also: &["su", "id", "exit"],
};

pub(super) struct Sudo;

impl Command for Sudo {
    fn name(&self) -> &'static str {
        "sudo"
    }

    fn summary(&self) -> &'static str {
        "Exécute une commande en tant que root (ou un autre utilisateur), selon /etc/sudoers."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn opens_shell(&self, arguments: &[String]) -> bool {
        request::opens_shell(arguments)
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        context.charge_arguments()?;
        let mut letters_read = 0;
        let request = Request::read(context.arguments(), &mut letters_read);
        context.charge_uncounted(cost::read(letters_read))?;
        let request = match request {
            Ok(request) => request,
            Err(refusal) => return Ok(refusal),
        };
        let uid = context.credentials().uid();
        if request.forgets_password {
            context.authentications().forget(uid);
        }
        if let Some(answer) = request.answer_without_rules(context.is_alone_on_line()) {
            return Ok(answer);
        }
        let ruling = match Ruling::of(&request, context)? {
            Ok(ruling) => ruling,
            Err(refusal) => return Ok(refusal),
        };
        let now_ms = context.now_ms();
        let is_remembered = context.authentications().is_valid(uid, now_ms);
        if is_remembered {
            // Chaque usage la prolonge ; une règle NOPASSWD n'en crée pas.
            context.authentications().renew(uid, now_ms);
        }
        let warning = ruling.warning.clone();
        let result = if is_remembered || uid == 0 || ruling.is_passwordless {
            ruling.carry_out(context)?
        } else if context.is_alone_on_line() {
            context.read_lines(Box::new(PasswordPrompt::new(ruling, context)));
            CommandResult::success("")
        } else {
            CommandResult::not_alone_on_line("sudo", &ruling.example())
        };
        Ok(result.after_error(&warning))
    }
}
