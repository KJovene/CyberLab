//! Scripts bash de l'onglet Code, copiés dans `~/scripts` sur la machine du joueur.

use serde::ser::SerializeMap;
use serde::{Serialize, Serializer};

use crate::events::GameEvent;
use crate::vfs::{
    Author, Credentials, DIRECTORY_MODE, FILE_MODE, NodeKind, Vfs, VfsError, WriteMode,
};

/// Résultat d'une écriture demandée par le joueur.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "typescript",
    derive(ts_rs::TS),
    ts(type = "{ ok: true, changed: boolean, } | { ok: false, message: string, }")
)]
pub enum FileWriteOutcome {
    /// Le fichier avait déjà ce contenu : rien n'est noté.
    Unchanged,
    Written,
    /// Message à afficher.
    Refused(String),
}

impl FileWriteOutcome {
    pub(super) fn invalid_path() -> Self {
        Self::refused(
            "nom de script invalide : un fichier .sh de ~/scripts (lettres, chiffres, _ . / -).",
        )
    }

    pub(super) fn too_large() -> Self {
        Self::refused("script trop volumineux pour ta machine (100 Ko au plus).")
    }

    pub(super) fn full_journal() -> Self {
        Self::refused(
            "journal des fichiers de la partie plein : recommence la mission pour repartir de zéro.",
        )
    }

    fn refused(reason: &str) -> Self {
        Self::Refused(format!("(CyberLab) {reason}"))
    }
}

/// `{ "ok": true, "changed": … }` ou `{ "ok": false, "message": … }`, comme le dit son type TypeScript.
impl Serialize for FileWriteOutcome {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut fields = serializer.serialize_map(Some(2))?;
        fields.serialize_entry("ok", &!matches!(self, Self::Refused(_)))?;
        match self {
            Self::Refused(message) => fields.serialize_entry("message", message)?,
            other => fields.serialize_entry("changed", &(*other == Self::Written))?,
        }
        fields.end()
    }
}

/// Dossier `~/scripts` d'un joueur.
pub(super) struct ScriptFolder<'a> {
    path: String,
    who: &'a Credentials,
}

/// Ce qu'une écriture a fait.
pub(super) struct Deposit {
    /// Dossiers créés, même si l'écriture a échoué ensuite.
    pub(super) directories: Vec<String>,
    /// Le fichier, et s'il existait déjà.
    pub(super) file: Result<(String, bool), VfsError>,
}

impl<'a> ScriptFolder<'a> {
    pub(super) fn new(home: &str, who: &'a Credentials) -> Self {
        Self {
            path: format!("{home}/scripts"),
            who,
        }
    }

    /// Contenu d'un script ; `None` s'il est absent, illisible, ou n'est pas un fichier.
    pub(super) fn read<'f>(&self, path: &str, files: &'f Vfs) -> Option<&'f str> {
        let path = format!("{}/{path}", self.path);
        let info = files.stat(&path, self.who).ok()?;
        let is_file = info.kind() == NodeKind::File;
        is_file.then(|| files.read(&path, self.who).ok()).flatten()
    }

    /// Écrit un script, dont le chemin est déjà vérifié, et crée les dossiers qui y mènent.
    pub(super) fn write(&self, path: &str, content: &str, files: &mut Vfs, now_ms: i64) -> Deposit {
        let mut directories = Vec::new();
        let file = self.write_noting(path, content, files, now_ms, &mut directories);
        Deposit { directories, file }
    }

    fn write_noting(
        &self,
        path: &str,
        content: &str,
        files: &mut Vfs,
        now_ms: i64,
        created: &mut Vec<String>,
    ) -> Result<(String, bool), VfsError> {
        let author = Author::new(self.who, now_ms);
        let parents = path.rsplit_once('/').map(|(parents, _)| parents);
        let mut directory = self.path.clone();
        let mut inner = parents.into_iter().flat_map(|parents| parents.split('/'));
        loop {
            match files.stat(&directory, self.who) {
                Ok(info) if info.kind() != NodeKind::Directory => {
                    return Err(VfsError::NotADirectory);
                }
                Ok(_) => {}
                Err(_) => {
                    files.create_directory(&directory, DIRECTORY_MODE, &author)?;
                    created.push(directory.clone());
                }
            }
            match inner.next() {
                Some(name) => directory = format!("{directory}/{name}"),
                None => break,
            }
        }
        let path = format!("{}/{path}", self.path);
        let existed = files.stat(&path, self.who).is_ok();
        files.write(&path, content, WriteMode::Replace, FILE_MODE, &author)?;
        Ok((path, existed))
    }
}

impl Deposit {
    /// Le monde a changé : l'action doit rester au journal, même si le fichier n'a pas pu être écrit.
    pub(super) fn has_changed(&self) -> bool {
        self.file.is_ok() || !self.directories.is_empty()
    }

    /// Événements à noter, pour la machine d'adresse `host`.
    pub(super) fn events(&self, host: &str) -> Vec<GameEvent> {
        let created = |path: &String| GameEvent::FileCreated {
            host: host.to_owned(),
            path: path.clone(),
        };
        let mut events: Vec<GameEvent> = self.directories.iter().map(created).collect();
        match &self.file {
            Ok((path, true)) => events.push(GameEvent::FileModified {
                host: host.to_owned(),
                path: path.clone(),
            }),
            Ok((path, false)) => events.push(created(path)),
            Err(_) => {}
        }
        events
    }

    pub(super) fn outcome(&self, path: &str) -> FileWriteOutcome {
        match &self.file {
            Ok(_) => FileWriteOutcome::Written,
            Err(error) => FileWriteOutcome::refused(&format!(
                "impossible de copier scripts/{path} dans ta machine : {error}"
            )),
        }
    }
}
