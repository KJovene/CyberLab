use std::borrow::Cow;
use std::cell::Cell;
use std::fmt;
use std::rc::Rc;

use super::line::Line;
use super::place::Place;
use crate::events::GameEvent;
use crate::limits::{MAX_OUTPUT_LENGTH, cost};
use crate::shell::output::{Stream, truncate};
use crate::shell::session::ShellState;
use crate::text::cut;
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

/// Texte capturé, dont les caractères sont déjà comptés.
#[derive(Default)]
pub(super) struct CapturedText {
    text: String,
    characters: u64,
}

impl CapturedText {
    /// Travail de le couper : il n'est relu que s'il est trop long.
    pub(super) fn cost_of_cutting(&self) -> u64 {
        if self.characters > MAX_OUTPUT_LENGTH {
            cost::measured(self.text.len())
        } else {
            0
        }
    }

    /// Le texte et son nombre de caractères, sans ce qui dépasse la limite.
    pub(super) fn cut(mut self) -> (String, u64) {
        if self.characters > MAX_OUTPUT_LENGTH {
            let kept = cut(&self.text, MAX_OUTPUT_LENGTH).map(str::len);
            self.text.truncate(kept.unwrap_or(self.text.len()));
            self.characters = MAX_OUTPUT_LENGTH;
        }
        (self.text, self.characters)
    }

    /// Le même, avec un avertissement s'il a été coupé.
    pub(super) fn cut_with_notice(self) -> String {
        if self.characters > MAX_OUTPUT_LENGTH {
            truncate(self.text)
        } else {
            self.text
        }
    }
}

impl Capture {
    fn write(&self, text: &str) {
        if self.is_full() {
            return;
        }
        let mut captured = self.0.take();
        captured.text.push_str(text);
        captured.characters += text.chars().count() as u64;
        self.0.set(captured);
    }

    /// La suite est perdue : celui qui lit coupe de toute façon.
    fn is_full(&self) -> bool {
        let captured = self.0.take();
        let is_full = captured.characters > MAX_OUTPUT_LENGTH;
        self.0.set(captured);
        is_full
    }

    pub(super) fn into_output(self) -> CapturedText {
        self.0.take()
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
    /// Ce qui est écrit là est perdu : ce n'est pas la peine de le préparer.
    pub(super) fn loses(&self, destination: &Destination) -> bool {
        match destination {
            Destination::Screen => self.screen.is_full(Stream::Stdout),
            Destination::ScreenErrors => self.screen.is_full(Stream::Stderr),
            Destination::Capture(capture) => capture.is_full(),
            Destination::File(_) => false,
            Destination::Nothing => true,
        }
    }

    /// Écrit la sortie d'une commande.
    pub(super) fn write(&mut self, text: &str, destination: &Destination) -> Result<(), VfsError> {
        if self.loses(destination) {
            return Ok(());
        }
        self.context.work.note_uncounted(cost::measured(text.len()));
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
        // Dans un fichier, une seule écriture ; ailleurs, le message n'est pas recopié pour si peu.
        let message = if let Destination::File(_) = destination {
            Cow::Owned(format!("{message}\n"))
        } else {
            Cow::Borrowed(message)
        };
        self.write(&message, destination)?;
        match destination {
            Destination::Screen | Destination::Capture(_) => self.write("\n", destination),
            _ => Ok(()),
        }
    }

    /// Message du shell lui-même, tel que le script en cours le montre ; perdu si sa destination le refuse.
    pub(super) fn report(&mut self, message: &str, destination: &Destination, place: Place<'_>) {
        let _ = self.write_situated(message, destination, place);
    }

    /// Écrit un message, tel que le script en cours le montre.
    pub(super) fn write_situated(
        &mut self,
        message: &str,
        destination: &Destination,
        place: Place<'_>,
    ) -> Result<(), VfsError> {
        if self.loses(destination) {
            return Ok(());
        }
        let (situated, work) = place.situate(message);
        let work = work + cost::measured(message.len());
        self.context.work.note_uncounted(work);
        if let Cow::Owned(situated) = &situated {
            // Chaque début de ligne remplacé coûte plus que sa copie.
            let added = situated.len().saturating_sub(message.len());
            self.context.work.note_uncounted(cost::searched(added) * 2);
        }
        self.write_message(&situated, destination)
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
