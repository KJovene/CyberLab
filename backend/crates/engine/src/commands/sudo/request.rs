use super::super::CommandResult;

const USAGE: &str = "usage: sudo -h | -K | -k | -V
usage: sudo -v [-ABkNnS] [-g group] [-h host] [-p prompt] [-u user]
usage: sudo -l [-ABkNnS] [-g group] [-h host] [-p prompt] [-U user] [-u user] [command [arg ...]]
usage: sudo [-ABbEHkNnPS] [-r role] [-t type] [-C num] [-D directory] [-g group] [-h host] [-p prompt] [-R directory] [-T timeout] [-u user] [VAR=value] [-i | -s] [command [arg ...]]
usage: sudo -e [-ABkNnS] [-r role] [-t type] [-C num] [-D directory] [-g group] [-h host] [-p prompt] [-R directory] [-T timeout] [-u user] file ...";

/// Ce qu'une ligne `sudo …` demande.
#[derive(Debug)]
pub(super) struct Request<'a> {
    /// `-l`
    pub(super) lists_rules: bool,
    /// `-k`
    pub(super) forgets_password: bool,
    pub(super) shell: Option<ShellKind>,
    /// Utilisateur dont on prend l'identité.
    pub(super) target: &'a str,
    pub(super) command: &'a [String],
}

/// Shell à ouvrir.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum ShellKind {
    /// `-i`
    Login,
    /// `-s`
    Plain,
}

impl ShellKind {
    fn option(self) -> &'static str {
        match self {
            Self::Login => "-i",
            Self::Plain => "-s",
        }
    }
}

impl<'a> Request<'a> {
    /// Lit les options, jusqu'au nom de la commande.
    pub(super) fn read(arguments: &'a [String]) -> Result<Self, CommandResult> {
        let mut request = Self {
            lists_rules: false,
            forgets_password: false,
            shell: None,
            target: "root",
            command: arguments,
        };
        while let Some((first, rest)) = request.command.split_first() {
            let Some(letters) = first.strip_prefix('-').filter(|l| !l.is_empty()) else {
                break;
            };
            request.command = rest;
            if letters == "-" {
                break;
            }
            if letters.starts_with('-') {
                return Err(CommandResult::unsupported_option("sudo", first));
            }
            request.read_letters(letters)?;
        }
        Ok(request)
    }

    fn read_letters(&mut self, letters: &'a str) -> Result<(), CommandResult> {
        for (index, letter) in letters.char_indices() {
            match letter {
                'l' => self.lists_rules = true,
                'k' | 'K' => self.forgets_password = true,
                'i' => self.shell = Some(ShellKind::Login),
                's' => self.shell = Some(ShellKind::Plain),
                'u' => {
                    let attached = &letters[index + 1..];
                    self.target = if !attached.is_empty() {
                        attached
                    } else if let Some((next, rest)) = self.command.split_first() {
                        self.command = rest;
                        next
                    } else {
                        let message = format!("sudo: option requires an argument -- 'u'\n{USAGE}");
                        return Err(CommandResult::failure(message, 1));
                    };
                    return Ok(());
                }
                _ => {
                    let option = format!("-{letter}");
                    return Err(CommandResult::unsupported_option("sudo", &option));
                }
            }
        }
        Ok(())
    }

    /// Réponse aux demandes qui ne dépendent pas de `/etc/sudoers` ; `None` pour les autres.
    pub(super) fn answer_without_rules(&self, is_alone_on_line: bool) -> Option<CommandResult> {
        let Some(shell) = self.shell else {
            let is_empty = !self.lists_rules && self.command.is_empty();
            return is_empty.then(|| {
                if self.forgets_password {
                    CommandResult::success("")
                } else {
                    CommandResult::failure(USAGE, 1)
                }
            });
        };
        let option = shell.option();
        if !self.command.is_empty() {
            let command = self.command.join(" ");
            let message = format!(
                "(CyberLab) « sudo {option} commande » n'est pas simulé : tape « sudo {command} »."
            );
            return Some(CommandResult::failure(message, 2));
        }
        // Une ligne garde la même identité du début à la fin.
        let example = format!("sudo {option}");
        (!is_alone_on_line).then(|| CommandResult::not_alone_on_line("sudo", &example))
    }
}

/// Vrai si ces arguments ouvrent un shell (`-i`, `-s` avant la commande), qu'ils soient corrects ou non.
pub(super) fn opens_shell(arguments: &[String]) -> bool {
    let mut arguments = arguments.iter();
    while let Some(argument) = arguments.next() {
        let Some(letters) = argument.strip_prefix('-') else {
            return false;
        };
        if letters.is_empty() || letters == "-" {
            return false;
        }
        if letters.starts_with('-') {
            continue;
        }
        for (index, letter) in letters.char_indices() {
            match letter {
                'i' | 's' => return true,
                'u' => {
                    if index + 1 == letters.len() {
                        arguments.next();
                    }
                    break;
                }
                _ => {}
            }
        }
    }
    false
}
