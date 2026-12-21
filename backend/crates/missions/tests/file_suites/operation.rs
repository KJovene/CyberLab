//! Opérations sur un disque, au format de `backend/corpus/README.md`.

use cyberlab_engine::vfs::{
    Author, Credentials, DIRECTORY_MODE, FILE_MODE, FinalLink, NodeInfo, NodeKind, Vfs, VfsError,
    WriteMode,
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::short_form::short_text;

#[derive(Deserialize)]
#[serde(tag = "name", content = "arguments", rename_all = "camelCase")]
pub enum Operation {
    Write {
        path: Text,
        content: Text,
        #[serde(default)]
        append: bool,
        mode: Option<Mode>,
    },
    Mkdir {
        path: Text,
        mode: Option<Mode>,
    },
    #[serde(rename_all = "camelCase")]
    Mkdirp {
        path: Text,
        mode: Option<Mode>,
        parent_mode: Option<Mode>,
    },
    Touch {
        path: Text,
        mode: Option<Mode>,
    },
    Remove {
        path: Text,
    },
    Rmdir {
        path: Text,
    },
    Rename {
        from: Text,
        to: Text,
    },
    Symlink {
        target: Text,
        path: Text,
    },
    Chmod {
        path: Text,
        mode: Mode,
    },
    Chown {
        path: Text,
        owner: Option<u32>,
        group: Option<u32>,
        follow: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    Utime {
        path: Text,
        mtime_ms: i64,
    },
    Read {
        path: Text,
    },
    List {
        path: Text,
    },
    Stat {
        path: Text,
    },
    Lstat {
        path: Text,
    },
    Realpath {
        path: Text,
    },
    PathOfIno {
        ino: u64,
    },
    Usage {},
    NodeCount {},
    WalkSteps {},
}

/// Texte, ou texte démesuré écrit en court.
#[derive(Deserialize)]
#[serde(untagged)]
pub enum Text {
    Plain(String),
    Repeated {
        prefix: String,
        repeat: String,
        times: usize,
    },
}

impl Text {
    pub fn text(&self) -> String {
        match self {
            Self::Plain(text) => text.clone(),
            Self::Repeated {
                prefix,
                repeat,
                times,
            } => format!("{prefix}{}", repeat.repeat(*times)),
        }
    }
}

/// Droits en octal : `"644"`.
#[derive(Deserialize)]
#[serde(try_from = "String")]
pub struct Mode(u32);

impl TryFrom<String> for Mode {
    type Error = std::num::ParseIntError;

    fn try_from(octal: String) -> Result<Self, Self::Error> {
        u32::from_str_radix(&octal, 8).map(Self)
    }
}

fn mode_or(mode: &Option<Mode>, default: u32) -> u32 {
    mode.as_ref().map_or(default, |mode| mode.0)
}

impl Operation {
    /// Applique l'opération et renvoie son résultat, `null` si elle n'en a pas. `last_steps` : composants parcourus par
    /// la précédente.
    pub fn apply(
        &self,
        vfs: &mut Vfs,
        who: &Credentials,
        now_ms: i64,
        last_steps: u64,
    ) -> Result<Value, VfsError> {
        let author = Author::new(who, now_ms);
        let done = match self {
            Self::Write {
                path,
                content,
                append,
                mode,
            } => {
                let write_mode = if *append {
                    WriteMode::Append
                } else {
                    WriteMode::Replace
                };
                let mode = mode_or(mode, FILE_MODE);
                vfs.write(&path.text(), &content.text(), write_mode, mode, &author)
            }
            Self::Mkdir { path, mode } => {
                vfs.create_directory(&path.text(), mode_or(mode, DIRECTORY_MODE), &author)
            }
            Self::Mkdirp {
                path,
                mode,
                parent_mode,
            } => {
                let mode = mode_or(mode, DIRECTORY_MODE);
                let parent_mode = mode_or(parent_mode, DIRECTORY_MODE);
                vfs.create_directories(&path.text(), mode, parent_mode, &author)
            }
            Self::Touch { path, mode } => {
                let created = vfs.touch(&path.text(), mode_or(mode, FILE_MODE), &author)?;
                return Ok(json!(created));
            }
            Self::Remove { path } => vfs.remove(&path.text(), &author),
            Self::Rmdir { path } => vfs.remove_directory(&path.text(), &author),
            Self::Rename { from, to } => vfs.rename(&from.text(), &to.text(), &author),
            Self::Symlink { target, path } => vfs.symlink(&target.text(), &path.text(), &author),
            Self::Chmod { path, mode } => vfs.set_mode(&path.text(), mode.0, &author),
            Self::Chown {
                path,
                owner,
                group,
                follow,
            } => {
                let final_link = if *follow == Some(false) {
                    FinalLink::Keep
                } else {
                    FinalLink::Follow
                };
                vfs.set_owner(&path.text(), *owner, *group, final_link, &author)
            }
            Self::Utime { path, mtime_ms } => vfs.set_mtime(&path.text(), *mtime_ms, &author),
            _ => return self.observe(vfs, who, last_steps),
        };
        done.map(|()| Value::Null)
    }

    /// Résultat d'une opération qui ne change rien au disque.
    fn observe(&self, vfs: &Vfs, who: &Credentials, last_steps: u64) -> Result<Value, VfsError> {
        Ok(match self {
            Self::Read { path } => short_text(vfs.read(&path.text(), who)?),
            Self::List { path } => json!(vfs.list(&path.text(), who)?),
            Self::Stat { path } => described(&vfs.stat(&path.text(), who)?),
            Self::Lstat { path } => described(&vfs.lstat(&path.text(), who)?),
            Self::Realpath { path } => json!(vfs.real_path(&path.text(), who)?),
            Self::PathOfIno { ino } => json!(vfs.path_of(*ino)),
            Self::Usage {} => json!(vfs.used_space()),
            Self::NodeCount {} => json!(vfs.node_count()),
            _ => json!(last_steps),
        })
    }

    /// Chemin où l'opération écrit en suivant un lien final, s'il y en a un.
    pub fn written_path(&self) -> Option<String> {
        match self {
            Self::Write { path, .. } | Self::Touch { path, .. } => Some(path.text()),
            _ => None,
        }
    }
}

/// Emojis du disque : le moteur TypeScript compte chacun pour deux caractères (`DIVERGENCES.md`).
pub fn emojis(vfs: &Vfs) -> u64 {
    let is_emoji = |character: &char| character.len_utf16() == 2;
    let count = |text: String| text.chars().filter(is_emoji).count() as u64;
    texts(vfs, &all_nodes(vfs)).map(count).sum()
}

/// Tous les nœuds d'un disque, un dossier avant son contenu.
pub fn all_nodes(vfs: &Vfs) -> Vec<(String, NodeInfo)> {
    let paths = vfs.tree("/").expect("racine");
    let described = paths.into_iter().map(|path| {
        let info = vfs.lstat(&path, &Credentials::root());
        (path, info.expect("nœud listé"))
    });
    described.collect()
}

/// Ce qui occupe la place du disque : le contenu de chaque fichier et la cible de chaque lien.
pub fn texts(vfs: &Vfs, nodes: &[(String, NodeInfo)]) -> impl Iterator<Item = String> {
    let root = Credentials::root();
    nodes.iter().map(move |(path, info)| match info.kind() {
        NodeKind::File => vfs.read(path, &root).expect("fichier lisible").to_owned(),
        NodeKind::Directory => String::new(),
        NodeKind::Symlink => info.target().expect("cible d'un lien").to_owned(),
    })
}

/// Résultat de `stat`.
fn described(info: &NodeInfo) -> Value {
    let mut node = node_fields(info);
    node["links"] = json!(info.links());
    if let Some(device) = info.device() {
        node["device"] = json!({ "major": device.major(), "minor": device.minor() });
    }
    node
}

/// Ce que l'arbre final garde d'un nœud, hormis son chemin.
pub fn node_fields(info: &NodeInfo) -> Value {
    let kind = match info.kind() {
        NodeKind::File => "file",
        NodeKind::Directory => "dir",
        NodeKind::Symlink => "symlink",
    };
    let permissions = info.permissions();
    let mut node = json!({
        "kind": kind,
        "ino": info.ino(),
        "owner": permissions.owner(),
        "group": permissions.group(),
        "mode": format!("{:o}", permissions.mode()),
        "mtimeMs": info.mtime_ms(),
        "size": info.size(),
    });
    if let Some(target) = info.target() {
        node["target"] = json!(target);
    }
    node
}
