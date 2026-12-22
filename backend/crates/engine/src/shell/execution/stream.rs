use std::cell::Cell;
use std::fmt;
use std::rc::Rc;

use super::line::Line;
use super::place::Place;
use crate::events::GameEvent;
use crate::limits::MAX_OUTPUT_LENGTH;
use crate::shell::session::ShellState;
use crate::vfs::{Author, Credentials, VfsError, WriteMode};
use crate::world::HostId;

/// Entrée et sorties d'une commande.
#[derive(Clone)]
pub(super) struct Streams<'s> {
    pub(super) stdin: &'s str,
    pub(super) stdout: Destination,
    pub(super) stderr: Destination,
}

impl Streams<'_> {
    /// Les mêmes sorties : l'entrée a déjà été lue.
    pub(super) fn after_reading(self) -> Self {
        Self { stdin: "", ..self }
    }
}

/// Où va une sortie. Une copie (`2>&1`) mène au même endroit.
#[derive(Debug, Clone)]
pub(super) enum Destination {
    /// Sortie standard de la ligne.
    Screen,
    /// Erreurs de la ligne.
    ScreenErrors,
    Capture(Capture),
    File(Rc<OpenFile>),
    /// `/dev/null`
    Nothing,
}

/// Texte gardé pour la commande suivante d'un tube, ou pour un `$(…)`.
#[derive(Clone, Default)]
pub(super) struct Capture(Rc<Cell<CapturedText>>);

impl fmt::Debug for Capture {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Capture")
    }
}

#[derive(Default)]
struct CapturedText {
    text: String,
    characters: u64,
}

impl Capture {
    fn write(&self, text: &str) {
        let mut captured = self.0.take();
        // Au-delà, la suite est perdue : celui qui lit coupe de toute façon.
        if captured.characters <= MAX_OUTPUT_LENGTH {
            captured.text.push_str(text);
            captured.characters += text.chars().count() as u64;
        }
        self.0.set(captured);
    }

    pub(super) fn into_text(self) -> String {
        self.0.take().text
    }
}

/// Fichier ouvert en écriture par une redirection, avec l'identité du shell qui l'a ouvert.
#[derive(Debug)]
pub(super) struct OpenFile {
    host: HostId,
    path: String,
    owner: Rc<Credentials>,
    mode: u32,
    /// Sa création ou sa modification a déjà donné un événement.
    is_reported: Cell<bool>,
}

impl OpenFile {
    pub(super) fn new(path: String, mode: u32, shell: &ShellState, is_reported: bool) -> Self {
        Self {
            host: shell.host(),
            path,
            owner: Rc::clone(shell.credentials()),
            mode,
            is_reported: Cell::new(is_reported),
        }
    }
}

impl Line<'_> {
    /// Écrit la sortie d'une commande.
    pub(super) fn write(&mut self, text: &str, destination: &Destination) -> Result<(), VfsError> {
        match destination {
            Destination::Screen => self.screen.print(text),
            Destination::ScreenErrors => self.screen.print_error(text),
            Destination::Capture(capture) => capture.write(text),
            Destination::File(file) => self.append_to(file, text)?,
            Destination::Nothing => {}
        }
        Ok(())
    }

    /// Écrit un message d'erreur, qui n'a pas de retour à la ligne final : il en reçoit un partout sauf à l'écran.
    pub(super) fn write_message(
        &mut self,
        message: &str,
        destination: &Destination,
    ) -> Result<(), VfsError> {
        if message.is_empty() || message.ends_with('\n') {
            return self.write(message, destination);
        }
        self.write(&format!("{message}\n"), destination)
    }

    /// Message du shell lui-même, tel que le script en cours le montre ; perdu si sa destination le refuse.
    pub(super) fn report(&mut self, message: &str, destination: &Destination, place: Place<'_>) {
        self.report_as_is(&place.situate(message), destination);
    }

    /// Message du shell qui dit déjà d'où il vient.
    pub(super) fn report_as_is(&mut self, message: &str, destination: &Destination) {
        let _ = self.write_message(message, destination);
    }

    fn append_to(&mut self, file: &OpenFile, text: &str) -> Result<(), VfsError> {
        let world = &mut *self.context.world;
        let author = Author::new(&file.owner, world.clock().now_ms());
        let host = world.host_mut(file.host);
        let files = host.files_mut();
        files.write(&file.path, text, WriteMode::Append, file.mode, &author)?;
        if !text.is_empty() && !file.is_reported.replace(true) {
            self.context.events.emit(GameEvent::FileModified {
                host: host.ip().to_owned(),
                path: file.path.clone(),
            });
        }
        Ok(())
    }
}
