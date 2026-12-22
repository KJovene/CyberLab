//! Où sont installées les commandes, et ce que le shell comprend lui-même.
//!
//! Les commandes de CyberLab ne sont pas des fichiers du monde : elles sont supposées installées dans `/usr/bin`,
//! `/usr/sbin` ou `/usr/local/bin`. `which`, `type` et un nom écrit avec son chemin (`/usr/bin/cat f`) emploient ces
//! mêmes emplacements.

use std::sync::LazyLock;

use super::CommandRegistry;
use crate::vfs::{Credentials, NodeKind, Vfs};

/// Commandes internes de bash 5.2, simulées ou non.
const BUILTINS: [&str; 61] = [
    "alias",
    "bg",
    "bind",
    "break",
    "builtin",
    "caller",
    "cd",
    "command",
    "compgen",
    "complete",
    "compopt",
    "continue",
    "declare",
    "dirs",
    "disown",
    "echo",
    "enable",
    "eval",
    "exec",
    "exit",
    "export",
    "false",
    "fc",
    "fg",
    "getopts",
    "hash",
    "help",
    "history",
    "jobs",
    "kill",
    "let",
    "local",
    "logout",
    "mapfile",
    "popd",
    "printf",
    "pushd",
    "pwd",
    "read",
    "readarray",
    "readonly",
    "return",
    "set",
    "shift",
    "shopt",
    "source",
    "suspend",
    "test",
    "times",
    "trap",
    "true",
    "type",
    "typeset",
    "ulimit",
    "umask",
    "unalias",
    "unset",
    "wait",
    ".",
    ":",
    "[",
];
/// Commandes internes qui existent aussi comme programmes (`/usr/bin/echo`).
const ALSO_PROGRAMS: [&str; 8] = [
    "echo", "printf", "pwd", "test", "[", "true", "false", "kill",
];
/// Commandes simulées qui n'existent que dans le shell : un programme qui en lance d'autres ne les trouve pas.
const SHELL_ONLY: [&str; 10] = [
    "cd", "export", "unset", "set", "exit", "history", "umask", "type", "source", ".",
];
/// Mots-clés de bash, simulés ou non.
const KEYWORDS: [&str; 22] = [
    "if", "then", "else", "elif", "fi", "case", "esac", "for", "select", "while", "until", "do",
    "done", "in", "function", "time", "{", "}", "!", "[[", "]]", "coproc",
];
/// Identité du système, qui voit tous les fichiers.
static ROOT: LazyLock<Credentials> = LazyLock::new(Credentials::root);
/// Début d'un programme compilé.
const ELF_SIGNATURE: &str = "\u{7f}ELF";

pub(super) fn is_builtin(name: &str) -> bool {
    BUILTINS.contains(&name)
}

pub(super) fn is_shell_only(name: &str) -> bool {
    SHELL_ONLY.contains(&name)
}

pub(super) fn is_keyword(name: &str) -> bool {
    KEYWORDS.contains(&name)
}

/// Dossier où une commande est installée ; `None` si elle n'est qu'interne au shell, ou inconnue.
pub(super) fn install_directory(name: &str, registry: &CommandRegistry) -> Option<&'static str> {
    if !registry.is_known(name) || (is_builtin(name) && !ALSO_PROGRAMS.contains(&name)) {
        return None;
    }
    Some(match name {
        "ifconfig" => "/usr/sbin",
        "submit" | "hint" => "/usr/local/bin",
        _ => "/usr/bin",
    })
}

/// Vrai si la commande `name` est installée dans `directory`. `/bin` et `/sbin` sont `/usr/bin` et `/usr/sbin`, comme
/// sur Debian 12.
pub(super) fn is_installed_in(directory: &str, name: &str, registry: &CommandRegistry) -> bool {
    let directory = match directory {
        "/bin" => "/usr/bin",
        "/sbin" => "/usr/sbin",
        other => other,
    };
    install_directory(name, registry) == Some(directory)
}

/// Commande dont le programme est à `path`, chemin absolu et simplifié. Un fichier que le monde y a mis l'emporte, sauf
/// s'il est compilé : c'est alors le programme lui-même.
pub(crate) fn program_at<'p>(
    path: &'p str,
    registry: &CommandRegistry,
    files: &Vfs,
) -> Option<&'p str> {
    let (directory, name) = path.rsplit_once('/')?;
    if !is_installed_in(directory, name, registry) {
        return None;
    }
    let root = &*ROOT;
    let is_replaced = files.stat(path, root).is_ok_and(|info| {
        let is_program = |text: &str| text.starts_with(ELF_SIGNATURE);
        info.kind() != NodeKind::File || !files.read(path, root).is_ok_and(is_program)
    });
    (!is_replaced).then_some(name)
}
