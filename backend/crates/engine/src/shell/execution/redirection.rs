use std::rc::Rc;

use super::command_scope::CommandScope;
use super::stream::{Destination, OpenFile, Streams};
use crate::events::GameEvent;
use crate::limits::cost;
use crate::shell::expansion::expand_words;
use crate::shell::stop::Stop;
use crate::shell::syntax::{Descriptor, Redirect, RedirectKind, Word};
use crate::text::is_number;
use crate::vfs::{Author, NodeKind, Vfs, VfsError, WriteMode};

const NULL_DEVICE: &str = "/dev/null";
/// Droits d'un fichier créé, avant de retirer l'umask.
const NEW_FILE_MODE: u32 = 0o666;
/// Travail d'ouvrir un fichier, en plus de lire son nom : son chemin est parcouru plusieurs fois.
const FILE_COST: u64 = 100;

/// Entrée et sorties d'une commande, redirections appliquées.
pub(super) struct Redirected {
    /// Contenu du fichier lu par `<` ; sinon, l'entrée ne change pas.
    pub(super) stdin: Option<String>,
    pub(super) stdout: Destination,
    pub(super) stderr: Destination,
}

/// Redirection impossible.
enum Failure {
    /// La commande n'est pas lancée, et ce message s'affiche.
    Refused(String),
    Stop(Stop),
}

impl From<Stop> for Failure {
    fn from(stop: Stop) -> Self {
        Self::Stop(stop)
    }
}

/// Descripteur désigné par un chemin de `/dev`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Device {
    Input,
    Output(Descriptor),
}

impl Device {
    fn at(path: &str) -> Option<Self> {
        match path {
            "/dev/stdin" | "/dev/fd/0" => Some(Self::Input),
            "/dev/stdout" | "/dev/fd/1" => Some(Self::Output(Descriptor::Output)),
            "/dev/stderr" | "/dev/fd/2" => Some(Self::Output(Descriptor::Errors)),
            _ => None,
        }
    }
}

impl Redirected {
    /// Destination actuelle d'un descripteur, à partager.
    fn destination(&self, descriptor: Descriptor) -> Destination {
        match descriptor {
            Descriptor::Output => self.stdout.clone(),
            Descriptor::Errors => self.stderr.clone(),
        }
    }

    fn assign(&mut self, descriptor: Descriptor, destination: Destination) {
        match descriptor {
            Descriptor::Output => self.stdout = destination,
            Descriptor::Errors => self.stderr = destination,
        }
    }

    fn assign_both(&mut self, destination: Destination) {
        self.stdout = destination.clone();
        self.stderr = destination;
    }
}

impl CommandScope<'_, '_> {
    /// Applique les redirections de gauche à droite. Si l'une échoue, son message va là où mènent déjà les erreurs (`cat
    /// 2>/dev/null < absent` ne dit rien), et la commande ne doit pas être lancée : `None`.
    pub(super) fn redirect(
        &mut self,
        redirects: &[Redirect],
        streams: &Streams<'_>,
    ) -> Result<Option<Redirected>, Stop> {
        let mut redirected = Redirected {
            stdin: None,
            stdout: streams.stdout.clone(),
            stderr: streams.stderr.clone(),
        };
        for redirect in redirects {
            match self.apply(redirect, &mut redirected) {
                Ok(()) => {}
                Err(Failure::Refused(message)) => {
                    let place = self.place;
                    self.line.report(&message, &redirected.stderr, place);
                    return Ok(None);
                }
                Err(Failure::Stop(stop)) => return Err(stop),
            }
        }
        Ok(Some(redirected))
    }

    fn apply(&mut self, redirect: &Redirect, redirected: &mut Redirected) -> Result<(), Failure> {
        let target = self.target(&redirect.target)?;
        match redirect.kind {
            RedirectKind::Input => {
                let path = self.resolve(&target);
                // `< /dev/stdin` : l'entrée reste la même.
                if Device::at(&path) != Some(Device::Input) {
                    redirected.stdin = Some(self.read(&target, path)?);
                }
            }
            RedirectKind::Output { from, appends } => {
                let destination = self.open(&target, appends, redirected)?;
                redirected.assign(from, destination);
            }
            RedirectKind::OutputAndErrors { appends } => {
                let destination = self.open(&target, appends, redirected)?;
                redirected.assign_both(destination);
            }
            RedirectKind::Duplicate { from } => match target.as_str() {
                "1" => redirected.assign(from, redirected.destination(Descriptor::Output)),
                "2" => redirected.assign(from, redirected.destination(Descriptor::Errors)),
                _ if target == "-" || is_number(&target) => {
                    return Err(Failure::Refused(format!(
                        "(CyberLab) la redirection « >&{target} » n'est pas simulée."
                    )));
                }
                // `>&fichier` : comme `&>fichier`.
                _ if from == Descriptor::Output => {
                    let path = self.resolve(&target);
                    let destination = self.open_file(&target, path, false)?;
                    redirected.assign_both(destination);
                }
                _ => return Err(ambiguous(&target)),
            },
        }
        Ok(())
    }

    /// Nom de fichier désigné par un mot, qui doit en donner exactement un.
    fn target(&mut self, word: &Word) -> Result<String, Failure> {
        let mut names = expand_words(std::slice::from_ref(word), self)?;
        match (names.pop(), names.is_empty()) {
            (Some(name), true) => Ok(name),
            _ => Err(ambiguous(word.raw())),
        }
    }

    fn resolve(&mut self, name: &str) -> String {
        let work = &mut self.line.context.work;
        work.note_uncounted(cost::path(name));
        Vfs::resolve(self.shell.directory(), name, self.shell.home())
    }

    /// Destination d'un `>` ou d'un `>>` : un fichier, ou l'une des sorties déjà ouvertes.
    fn open(
        &mut self,
        name: &str,
        appends: bool,
        redirected: &Redirected,
    ) -> Result<Destination, Failure> {
        let path = self.resolve(name);
        match Device::at(&path) {
            Some(Device::Output(descriptor)) => Ok(redirected.destination(descriptor)),
            Some(Device::Input) => Err(Failure::Refused(format!(
                "(CyberLab) la redirection vers {name} n'est pas simulée."
            ))),
            None => self.open_file(name, path, appends),
        }
    }

    /// Ouvre un fichier avant de lancer la commande : `>` le vide aussitôt, et l'un comme l'autre le crée s'il manque.
    ///
    /// Une ouverture donne un seul événement : `file_created`, ou `file_modified` dès que `>` vide le fichier ou que
    /// `>>` y ajoute du texte.
    fn open_file(
        &mut self,
        name: &str,
        path: String,
        appends: bool,
    ) -> Result<Destination, Failure> {
        if path == NULL_DEVICE {
            return Ok(Destination::Nothing);
        }
        self.line.context.work.note_uncounted(FILE_COST);
        if name.is_empty() {
            return Err(refused(name, VfsError::NotFound));
        }
        let shell = &*self.shell;
        let who = shell.credentials();
        let mode = NEW_FILE_MODE & !shell.umask();
        let world = &mut *self.line.context.world;
        let author = Author::new(who, world.clock().now_ms());
        let host = world.host_mut(shell.host());

        let existing = host.files().stat(&path, who).ok();
        // Un nom fini par `/` ne peut désigner qu'un dossier.
        if name.ends_with('/') && path != "/" {
            let is_other = existing.is_some_and(|info| info.kind() != NodeKind::Directory);
            let error = if is_other {
                VfsError::NotADirectory
            } else {
                VfsError::IsADirectory
            };
            return Err(refused(name, error));
        }
        let write_mode = if appends {
            WriteMode::Append
        } else {
            WriteMode::Replace
        };
        let files = host.files_mut();
        files
            .write(&path, "", write_mode, mode, &author)
            .map_err(|error| refused(name, error))?;
        // `/dev/null`, atteint par un lien : rien n'y est créé ni modifié.
        let is_device = files.stat(&path, who).is_ok_and(|i| i.device().is_some());
        let is_changed = existing.is_none() || !appends;
        if !is_device && is_changed {
            let (host, path) = (host.ip().to_owned(), path.clone());
            self.line.context.events.emit(match existing {
                Some(_) => GameEvent::FileModified { host, path },
                None => GameEvent::FileCreated { host, path },
            });
        }
        let file = OpenFile::new(path, mode, shell, is_device || is_changed);
        Ok(Destination::File(Rc::new(file)))
    }

    fn read(&mut self, name: &str, path: String) -> Result<String, Failure> {
        if path == NULL_DEVICE {
            return Ok(String::new());
        }
        if name.is_empty() {
            return Err(refused(name, VfsError::NotFound));
        }
        let context = &mut self.line.context;
        // Le chemin est simplifié une fois de plus.
        context.work.note_uncounted(FILE_COST + cost::path(name));
        let text = self.shell.read_file(name, context.world, context.events);
        let text = text.map_err(|error| refused(name, error))?;
        context.work.note_uncounted(cost::copied(text.len()));
        // Le moteur TypeScript relit ensuite la fiche du fichier : ce parcours du chemin compte aussi.
        let files = context.world.host(self.shell.host()).files();
        let _ = files.stat(&path, self.shell.credentials());
        Ok(text)
    }
}

fn ambiguous(name: &str) -> Failure {
    Failure::Refused(format!("bash: {name}: ambiguous redirect"))
}

fn refused(name: &str, error: VfsError) -> Failure {
    Failure::Refused(format!("bash: {name}: {}", reason(error)))
}

/// Refus d'un fichier ouvert par une redirection, avec les mots de bash.
pub(super) fn reason(error: VfsError) -> VfsError {
    match error {
        VfsError::AlreadyExists => VfsError::NotFound,
        other => other,
    }
}
