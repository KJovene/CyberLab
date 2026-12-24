//! Fichiers surveillés par une mission : ce qu'ils contiennent à la fin d'une ligne, et ce qu'un script y a écrit.

use std::fmt;
use std::rc::Rc;

use super::Host;
use crate::events::GameEvent;
use crate::limits::{Budget, Interruption};
use crate::vfs::{Credentials, FinalLink, Vfs, WriteState};

/// Fichier surveillé. Dès que son contenu change, il est testé ; un test vérifié donne un événement `file_matched`, qui
/// porte le nom du test.
pub struct FileWatch {
    /// Chemin absolu ; un lien à cette place n'est pas suivi.
    path: String,
    check: String,
    test: Box<dyn Fn(&str) -> bool>,
    reports_absence: bool,
    script_check: Option<String>,
}

impl FileWatch {
    /// `test` reçoit tout le contenu du fichier.
    pub fn new(
        path: impl Into<String>,
        check: impl Into<String>,
        test: impl Fn(&str) -> bool + 'static,
    ) -> Self {
        Self {
            path: path.into(),
            check: check.into(),
            test: Box::new(test),
            reports_absence: false,
            script_check: None,
        }
    }

    /// La disparition du fichier vérifie aussi le test.
    pub fn or_absent(self) -> Self {
        Self {
            reports_absence: true,
            ..self
        }
    }

    /// Teste aussi, sous le nom `check`, ce que chaque script lancé à l'invite a écrit lui-même dans le fichier.
    pub fn with_script_check(self, check: impl Into<String>) -> Self {
        Self {
            script_check: Some(check.into()),
            ..self
        }
    }

    fn matched(&self, host: &str, check: &str) -> GameEvent {
        GameEvent::FileMatched {
            host: host.to_owned(),
            path: self.path.clone(),
            check: check.to_owned(),
        }
    }
}

impl fmt::Debug for FileWatch {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "FileWatch({}, {})", self.path, self.check)
    }
}

/// Fichier surveillé et son dernier état vu, `None` s'il était absent.
#[derive(Debug, Clone)]
pub(super) struct WatchedFile {
    watch: Rc<FileWatch>,
    seen: Option<SeenFile>,
}

/// État d'un fichier à la fin d'une ligne. La date fait partie de l'état : un fichier réécrit à l'identique par une
/// action suivante a changé, et la mission peut l'attribuer à son nouvel auteur.
#[derive(Debug, Clone)]
struct SeenFile {
    ino: u64,
    mtime_ms: i64,
    state: WriteState,
    content: Rc<str>,
}

impl SeenFile {
    fn is(&self, other: &FoundFile<'_>) -> bool {
        (self.ino, self.mtime_ms) == (other.ino, other.mtime_ms)
            // Deux écritures d'une même action ont la même date : seul le contenu les distingue.
            && (self.state == other.state || *self.content == *other.content)
    }
}

/// État actuel d'un fichier surveillé.
struct FoundFile<'f> {
    ino: u64,
    mtime_ms: i64,
    state: WriteState,
    content: &'f str,
}

impl<'f> FoundFile<'f> {
    fn at(path: &str, files: &'f Vfs) -> Option<Self> {
        let info = files.lstat(path, Credentials::shared_root()).ok()?;
        let (state, content) = files.state_and_text(path, FinalLink::Keep)?;
        Some(Self {
            ino: info.ino(),
            mtime_ms: info.mtime_ms(),
            state,
            content,
        })
    }

    fn to_seen(&self) -> SeenFile {
        SeenFile {
            ino: self.ino,
            mtime_ms: self.mtime_ms,
            state: self.state,
            content: self.content.into(),
        }
    }
}

impl WatchedFile {
    /// Suit un fichier depuis le début de la partie : son premier contenu n'est pas testé.
    pub(super) fn new(watch: FileWatch, files: &Vfs) -> Self {
        let seen = FoundFile::at(&watch.path, files);
        Self {
            seen: seen.map(|found| found.to_seen()),
            watch: Rc::new(watch),
        }
    }

    /// Teste le fichier s'il a changé depuis le dernier appel.
    pub(super) fn check(
        &mut self,
        host: &str,
        files: &Vfs,
        budget: &dyn Budget,
    ) -> Result<Option<GameEvent>, Interruption> {
        let found = FoundFile::at(&self.watch.path, files);
        let is_unchanged = match (&self.seen, &found) {
            (None, None) => true,
            (Some(seen), Some(found)) => seen.is(found),
            _ => false,
        };
        if is_unchanged {
            return Ok(None);
        }
        let is_matched = match &found {
            None => self.watch.reports_absence,
            Some(found) => {
                budget.check()?;
                (self.watch.test)(found.content)
            }
        };
        self.seen = found.map(|found| found.to_seen());
        Ok(is_matched.then(|| self.watch.matched(host, &self.watch.check)))
    }
}

/// État, au début d'un script, de chaque fichier surveillé pour ce que les scripts y écrivent.
#[derive(Debug)]
pub(crate) struct ScriptStart(Vec<Option<WriteState>>);

impl ScriptStart {
    pub(super) fn of<'h>(hosts: impl Iterator<Item = &'h Host>) -> Self {
        let states =
            script_watches(hosts).map(|(host, watch, _)| host.files().write_state(&watch.path));
        Self(states.collect())
    }

    /// Teste ce qui a été écrit depuis : tout le contenu d'un fichier créé ou réécrit, sinon ce qui y a été ajouté.
    /// `charge` reçoit le nombre de caractères de chaque texte testé.
    pub(super) fn check<'h>(
        &self,
        hosts: impl Iterator<Item = &'h Host>,
        budget: &dyn Budget,
        charge: &mut dyn FnMut(u64),
    ) -> Result<Vec<GameEvent>, Interruption> {
        let mut events = Vec::new();
        for ((host, watch, check), before) in script_watches(hosts).zip(&self.0) {
            let written = host.files().written_since(&watch.path, *before);
            let Some(written) = written.filter(|written| !written.is_empty()) else {
                continue;
            };
            budget.check()?;
            charge(written.chars().count() as u64);
            if (watch.test)(written) {
                events.push(watch.matched(host.ip(), check));
            }
        }
        Ok(events)
    }
}

/// Fichiers surveillés pour ce que les scripts y écrivent, et le nom de ce test.
fn script_watches<'h>(
    hosts: impl Iterator<Item = &'h Host>,
) -> impl Iterator<Item = (&'h Host, &'h FileWatch, &'h str)> {
    hosts.flat_map(|host| {
        let watches = host.watches().iter().map(|watched| &*watched.watch);
        watches.filter_map(move |watch| Some((host, watch, watch.script_check.as_deref()?)))
    })
}
