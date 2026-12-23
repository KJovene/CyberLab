use std::fmt;

use super::line::Line;
use crate::events::GameEvent;
use crate::limits::{CHARACTERS_PER_UNIT, LimitExceeded, cost};
use crate::shell::reading_work::{ReadingWork, cost_of_text};
use crate::shell::session::ShellState;
use crate::shell::stop::Stop;
use crate::text::{cut, is_white_space};
use crate::vfs::{NodeKind, Vfs, VfsError};

/// Caractères d'un script, qu'il vienne d'un fichier, de `-c` ou de l'entrée standard.
const MAX_LENGTH: u64 = 100_000;
/// Début d'un programme compilé.
const ELF_SIGNATURE: &str = "\u{7f}ELF";
/// Interpréteurs acceptés après `#!` : bash, et sh, qui est ici le même shell.
const INTERPRETERS: [&str; 6] = [
    "/bin/bash",
    "/usr/bin/bash",
    "/bin/sh",
    "/usr/bin/sh",
    "/usr/bin/env bash",
    "/usr/bin/env sh",
];

/// Fichier d'un script, lu.
pub(super) struct ScriptFile {
    /// Chemin absolu.
    pub(super) path: String,
    pub(super) text: String,
}

/// Raison de ne pas exécuter un fichier.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Unreadable {
    File(VfsError),
    Binary { is_executed: bool },
    TooLong,
}

impl Unreadable {
    pub(super) fn status(self) -> u8 {
        match self {
            Self::File(VfsError::NotFound) => 127,
            _ => 126,
        }
    }
}

impl fmt::Display for Unreadable {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::File(error) => error.fmt(formatter),
            Self::Binary { is_executed: false } => {
                formatter.write_str("cannot execute binary file")
            }
            Self::Binary { is_executed: true } => {
                formatter.write_str("cannot execute binary file: Exec format error")
            }
            Self::TooLong => write!(
                formatter,
                "(CyberLab) script trop long ({MAX_LENGTH} caractères au plus)"
            ),
        }
    }
}

impl ScriptFile {
    /// Refus de l'interpréteur que nomme la première ligne d'un fichier lancé par son chemin (`#!…`).
    pub(super) fn check_interpreter(&self, name: &str) -> Result<(), String> {
        let Some(rest) = self.text.strip_prefix("#!") else {
            return Ok(());
        };
        let first_line = rest.split('\n').next().unwrap_or_default();
        let words = first_line.split(is_white_space);
        let words: Vec<&str> = words.filter(|word| !word.is_empty()).collect();
        let interpreter = words.join(" ");
        if INTERPRETERS.contains(&interpreter.as_str()) {
            return Ok(());
        }
        let program_length = if words.first() == Some(&"/usr/bin/env") {
            2
        } else {
            1
        };
        let program = words[..program_length.min(words.len())].join(" ");
        // Un interpréteur connu, mais des options : elles changeraient le déroulement.
        Err(if INTERPRETERS.contains(&program.as_str()) {
            format!(
                "bash: {name}: (CyberLab) les options de l'interpréteur (« #!{interpreter} ») ne sont pas simulées : écris #!{program} seul."
            )
        } else {
            format!(
                "bash: {name}: (CyberLab) l'interpréteur « {interpreter} » n'est pas simulé : seuls #!/bin/bash et #!/bin/sh le sont."
            )
        })
    }
}

impl Line<'_> {
    /// Lit un script avec l'identité du shell. `is_executed` : il est lancé par son chemin, et doit être exécutable.
    ///
    /// Le lire coûte au travail de la ligne : épuisé, toute la ligne s'arrête. Le parcourir pour le
    /// refuser coûte au travail de lecture.
    pub(super) fn read_script(
        &mut self,
        name: &str,
        is_executed: bool,
        shell: &ShellState,
    ) -> Result<Result<ScriptFile, Unreadable>, Stop> {
        self.context.work.note_uncounted(cost::path(name));
        let path = Vfs::resolve(shell.directory(), name, shell.home());
        let host = self.context.world.host(shell.host());
        let text = match read(host.files(), name, &path, is_executed, shell) {
            Ok(text) => text,
            Err(error) => return Ok(Err(Unreadable::File(error))),
        };
        self.context.events.emit(GameEvent::FileRead {
            host: host.ip().to_owned(),
            path: path.clone(),
        });
        let reading = &mut self.expansion_work.reading;
        if text.contains('\0') || text.starts_with(ELF_SIGNATURE) {
            reading.add(cost_of_text(text))?;
            return Ok(Err(Unreadable::Binary { is_executed }));
        }
        if let Err(error) = check_length(text, reading)? {
            return Ok(Err(error));
        }
        let text = text.to_owned();
        let units = 1 + text.chars().count() as u64 / CHARACTERS_PER_UNIT;
        let context = &mut self.context;
        let host = shell.host();
        if !context
            .work
            .spend(units, context.events, context.world, host)
        {
            return Err(Stop::WorkExhausted);
        }
        Ok(Ok(ScriptFile { path, text }))
    }
}

/// Refuse un texte trop long pour être un script.
///
/// Compter ses caractères coûte au travail de lecture, que le texte soit refusé ou non. Un script ordinaire, plus court
/// que la limite en octets, n'est pas parcouru et ne coûte rien ici.
pub(super) fn check_length(
    text: &str,
    reading: &mut ReadingWork,
) -> Result<Result<(), Unreadable>, LimitExceeded> {
    if text.len() as u64 <= MAX_LENGTH {
        return Ok(Ok(()));
    }
    let start = cut(text, MAX_LENGTH);
    reading.add(cost_of_text(start.unwrap_or(text)))?;
    Ok(match start {
        Some(_) => Err(Unreadable::TooLong),
        None => Ok(()),
    })
}

fn read<'f>(
    files: &'f Vfs,
    name: &str,
    path: &str,
    is_executed: bool,
    shell: &ShellState,
) -> Result<&'f str, VfsError> {
    let who = shell.credentials();
    files.check_trailing_slash(name, path, who)?;
    // Un dossier fermé ou des liens en boucle : bash dit aussi que le fichier n'existe pas.
    let info = files.stat(path, who).map_err(|_| VfsError::NotFound)?;
    if info.kind() == NodeKind::Directory {
        return Err(VfsError::IsADirectory);
    }
    if is_executed && !info.executable_by(who) {
        return Err(VfsError::PermissionDenied);
    }
    files.read(path, who)
}
