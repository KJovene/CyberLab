//! `cd` : change de dossier courant.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;
use crate::vfs::{NodeKind, VfsError};

static MANUAL: Manual = Manual {
    synopsis: &["cd [chemin]", "cd -"],
    description: &[
        "cd change le répertoire courant : le dossier où tes commandes travaillent. Un chemin qui commence par / part de la racine ; sinon, il part du dossier courant. .. désigne le dossier parent et ~ ton dossier personnel.",
        "Sans argument, cd revient dans ton dossier personnel ($HOME) ; cd - revient au dossier précédent ($OLDPWD) et l'affiche. Il faut le droit x (traverser) sur un dossier pour y entrer.",
    ],
    options: &[],
    examples: &[
        ("cd /var/log", "va dans le dossier des journaux."),
        ("cd ..", "remonte d'un dossier."),
        ("cd", "retourne dans ton dossier personnel."),
        ("cd -", "revient au dossier précédent."),
    ],
    not_simulated: Some("-L, -P, -e, -@ et CDPATH."),
    see_also: &["pwd", "ls"],
};

pub(in crate::commands) struct Cd;

impl Command for Cd {
    fn name(&self) -> &'static str {
        "cd"
    }

    fn summary(&self) -> &'static str {
        "Change de répertoire courant."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    /// Le chemin est découpé en noms.
    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let (target, is_shown) = match read_target(context) {
            Ok(target) => target,
            Err(refusal) => return Ok(refusal),
        };
        if target.is_empty() {
            return Ok(CommandResult::success(""));
        }
        let path = context.resolve(&target);
        let (directory, ino) = match find_directory(&target, path, context) {
            Ok(found) => found,
            Err(error) => return Ok(refuse(&format!("{target}: {error}"))),
        };
        let previous = context.directory().to_owned();
        let environment = context.environment_mut()?;
        environment.set("OLDPWD", previous)?;
        environment.set("PWD", directory.as_str())?;
        let shown = if is_shown {
            format!("{directory}\n")
        } else {
            String::new()
        };
        context.change_directory(directory, ino);
        Ok(CommandResult::success(shown))
    }
}

/// Dossier demandé, tel qu'écrit, et s'il faut l'afficher (`cd -`).
fn read_target(context: &CommandContext<'_>) -> Result<(String, bool), CommandResult> {
    let arguments = match context.arguments() {
        [first, rest @ ..] if first == "--" => rest,
        [first, ..] if first.starts_with('-') && first != "-" => {
            return Err(CommandResult::unsupported_option("cd", first));
        }
        arguments => arguments,
    };
    let variable = |name: &str| {
        let value = context.environment().get(name);
        let value = value.map(|value| value.to_string());
        value.ok_or_else(|| refuse(&format!("{name} not set")))
    };
    match arguments {
        [] => Ok((variable("HOME")?, false)),
        [target] if target == "-" => Ok((variable("OLDPWD")?, true)),
        [target] => Ok((target.clone(), false)),
        _ => Err(refuse("too many arguments")),
    }
}

/// Chemin et numéro du dossier désigné par `target`, si l'utilisateur peut y entrer. `path` : son chemin absolu.
fn find_directory(
    target: &str,
    path: String,
    context: &CommandContext<'_>,
) -> Result<(String, u64), VfsError> {
    let (files, who) = (context.files(), context.credentials());
    let (path, info) = match files.stat(&path, who) {
        Ok(info) => (path, info),
        // `cd .` dans un dossier déplacé : il existe toujours, ailleurs.
        Err(VfsError::NotFound) if target == "." => {
            let moved = context.directory_ino().and_then(|ino| files.path_of(ino));
            let path = moved.ok_or(VfsError::NotFound)?;
            let info = files.stat(&path, who)?;
            (path, info)
        }
        Err(error) => return Err(error),
    };
    if info.kind() != NodeKind::Directory {
        Err(VfsError::NotADirectory)
    } else if !info.executable_by(who) {
        Err(VfsError::PermissionDenied)
    } else {
        Ok((path, info.ino()))
    }
}

fn refuse(problem: &str) -> CommandResult {
    CommandResult::failure(format!("bash: cd: {problem}"), 1)
}
