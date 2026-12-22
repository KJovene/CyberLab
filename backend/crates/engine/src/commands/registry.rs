use std::collections::BTreeMap;

use super::Command;
use super::bash::{Bash, Source};
use super::builtins::{
    Cd, Colon, Echo, Export, False, HistoryCommand, Printf, Pwd, Set, Test, True, Type, Umask,
    Unset,
};
use super::cat::Cat;
use super::clear::Clear;
use super::curl::Curl;
use super::env::Env;
use super::exit::Exit;
use super::game::{HintCommand, Submit};
use super::id::Id;
use super::kill::Kill;
use super::nmap::Nmap;
use super::ps::Ps;
use super::su::Su;
use super::sudo::Sudo;
use super::which::Which;
use super::whoami::WhoAmI;

/// Commandes de CyberLab que ce moteur ne sait pas encore exécuter.
const UNPORTED: [&str; 78] = [
    "awk",
    "base64",
    "basename",
    "chgrp",
    "chmod",
    "chown",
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
    "file",
    "find",
    "ftp",
    "grep",
    "groups",
    "head",
    "help",
    "hostname",
    "htop",
    "ifconfig",
    "ip",
    "journalctl",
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
    "python",
    "python3",
    "realpath",
    "rev",
    "rm",
    "rmdir",
    "sed",
    "seq",
    "sha1sum",
    "sha256sum",
    "sort",
    "split",
    "ss",
    "ssh",
    "stat",
    "strings",
    "systemctl",
    "tail",
    "tee",
    "top",
    "touch",
    "tr",
    "tree",
    "uname",
    "uniq",
    "uptime",
    "w",
    "watch",
    "wc",
    "whereis",
    "who",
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
        let commands: [Box<dyn Command>; 34] = [
            Box::new(Bash::BASH),
            Box::new(Bash::SH),
            Box::new(Cat),
            Box::new(Cd),
            Box::new(Clear),
            Box::new(Colon),
            Box::new(Curl),
            Box::new(Echo),
            Box::new(Env),
            Box::new(Exit),
            Box::new(Export),
            Box::new(False),
            Box::new(HintCommand),
            Box::new(HistoryCommand),
            Box::new(Id),
            Box::new(Kill),
            Box::new(Nmap),
            Box::new(Printf),
            Box::new(Ps),
            Box::new(Pwd),
            Box::new(Set),
            Box::new(Source::DOT),
            Box::new(Source::SOURCE),
            Box::new(Su),
            Box::new(Submit),
            Box::new(Sudo),
            Box::new(Test::BRACKET),
            Box::new(Test::COMMAND),
            Box::new(True),
            Box::new(Type),
            Box::new(Umask),
            Box::new(Unset),
            Box::new(Which),
            Box::new(WhoAmI),
        ];
        for command in commands {
            registry.register(command);
        }
        registry
    }

    /// Ajoute une commande, à la place de celle du même nom.
    pub fn register(&mut self, command: Box<dyn Command>) {
        self.commands.insert(command.name(), command);
    }

    pub fn get(&self, name: &str) -> Option<&dyn Command> {
        self.commands.get(name).map(Box::as_ref)
    }

    /// Nom de la commande si elle existe dans CyberLab, mais pas encore ici.
    pub(crate) fn unported(&self, name: &str) -> Option<&'static str> {
        let known = UNPORTED.iter().find(|unported| **unported == name);
        known.copied().filter(|name| self.get(name).is_none())
    }

    /// La commande existe dans CyberLab, portée ou non.
    pub(super) fn is_known(&self, name: &str) -> bool {
        self.get(name).is_some() || UNPORTED.contains(&name)
    }
}
