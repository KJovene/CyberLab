use std::collections::BTreeMap;

use super::Command;
use super::cat::Cat;
use super::curl::Curl;
use super::game::{HintCommand, Submit};
use super::nmap::Nmap;

/// Commandes de CyberLab que ce moteur ne sait pas encore exécuter.
const UNPORTED: [&str; 107] = [
    ".",
    ":",
    "[",
    "awk",
    "base64",
    "basename",
    "bash",
    "cd",
    "chgrp",
    "chmod",
    "chown",
    "clear",
    "column",
    "comm",
    "cp",
    "crontab",
    "cut",
    "date",
    "df",
    "diff",
    "dirname",
    "du",
    "echo",
    "env",
    "exit",
    "export",
    "false",
    "file",
    "find",
    "ftp",
    "grep",
    "groups",
    "head",
    "help",
    "history",
    "hostname",
    "htop",
    "id",
    "ifconfig",
    "ip",
    "journalctl",
    "kill",
    "last",
    "less",
    "ln",
    "ls",
    "man",
    "md5sum",
    "mkdir",
    "more",
    "mv",
    "nc",
    "netstat",
    "nl",
    "node",
    "paste",
    "pgrep",
    "ping",
    "pkill",
    "printf",
    "ps",
    "pwd",
    "python",
    "python3",
    "realpath",
    "rev",
    "rm",
    "rmdir",
    "sed",
    "seq",
    "set",
    "sh",
    "sha1sum",
    "sha256sum",
    "sort",
    "source",
    "split",
    "ss",
    "ssh",
    "stat",
    "strings",
    "su",
    "sudo",
    "systemctl",
    "tail",
    "tee",
    "test",
    "top",
    "touch",
    "tr",
    "tree",
    "true",
    "type",
    "umask",
    "uname",
    "uniq",
    "unset",
    "uptime",
    "w",
    "watch",
    "wc",
    "whereis",
    "which",
    "who",
    "whoami",
    "xargs",
    "xxd",
];

/// Commandes disponibles, par nom.
pub struct CommandRegistry {
    commands: BTreeMap<&'static str, Box<dyn Command>>,
}

impl CommandRegistry {
    /// Toutes les commandes de CyberLab.
    pub fn with_defaults() -> Self {
        let mut registry = Self {
            commands: BTreeMap::new(),
        };
        registry.register(Box::new(Cat));
        registry.register(Box::new(Curl));
        registry.register(Box::new(HintCommand));
        registry.register(Box::new(Nmap));
        registry.register(Box::new(Submit));
        registry
    }

    /// Ajoute une commande, à la place de celle du même nom.
    pub fn register(&mut self, command: Box<dyn Command>) {
        self.commands.insert(command.name(), command);
    }

    pub fn get(&self, name: &str) -> Option<&dyn Command> {
        self.commands.get(name).map(Box::as_ref)
    }

    /// La commande existe dans CyberLab, mais pas encore ici.
    pub fn is_unported(&self, name: &str) -> bool {
        UNPORTED.contains(&name) && self.get(name).is_none()
    }
}
