//! Lecture des crontabs : une tâche lance-t-elle encore un programme donné ?

use std::collections::BTreeMap;

use crate::text::{is_white_space, trim};
use crate::vfs::{Credentials, Vfs};

/// Crontabs des utilisateurs, une par nom.
pub(in crate::world) const CRONTABS_DIRECTORY: &str = "/var/spool/cron/crontabs";
/// Groupe `crontab` de Debian, à qui est ce dossier.
pub(in crate::world) const CRONTAB_GID: u32 = 101;
const SYSTEM_CRONTAB: &str = "/etc/crontab";
const SYSTEM_CRONTABS_DIRECTORY: &str = "/etc/cron.d";

/// Crontabs d'une machine, lues avec les droits de root le temps d'un examen.
///
/// Comme dans la référence, chaque chemin lu est compté une fois. Le travail réel, lui, ne se fait qu'une fois par
/// fichier (des liens peuvent désigner le même) : compter ses caractères, puis chercher chaque texte pour chaque
/// utilisateur.
pub(super) struct CrontabReader<'a> {
    files: &'a Vfs,
    /// Fichier désigné par chaque chemin déjà lu ; `None` s'il n'y en a pas.
    paths: BTreeMap<String, Option<u64>>,
    /// Contenu et nombre de caractères de chaque fichier, par numéro de nœud.
    crontabs: BTreeMap<u64, Crontab<'a>>,
    /// Réponse de [`runs`] par fichier, texte cherché et utilisateur attendu.
    verdicts: BTreeMap<(u64, String, Option<String>), bool>,
    /// `/etc/crontab`, puis les fichiers de `/etc/cron.d`, listés une fois.
    system_paths: Option<Vec<String>>,
    /// Reçoit le nombre de caractères de chaque chemin lu.
    charge: &'a mut dyn FnMut(u64),
}

struct Crontab<'a> {
    text: &'a str,
    characters: u64,
}

impl<'a> CrontabReader<'a> {
    pub(super) fn new(files: &'a Vfs, charge: &'a mut dyn FnMut(u64)) -> Self {
        Self {
            files,
            paths: BTreeMap::new(),
            crontabs: BTreeMap::new(),
            verdicts: BTreeMap::new(),
            system_paths: None,
            charge,
        }
    }

    /// Vrai si une tâche lance, pour `user`, une commande qui contient `text` : dans sa crontab, dans `/etc/crontab` ou
    /// dans un fichier de `/etc/cron.d`. Comme cron, lit tous ces fichiers, même si le premier suffit.
    pub(super) fn launches(&mut self, text: &str, user: &str) -> bool {
        let own = format!("{CRONTABS_DIRECTORY}/{user}");
        let mut is_launched = self.runs_at(&own, text, None);
        for path in self.system_paths() {
            is_launched |= self.runs_at(&path, text, Some(user));
        }
        is_launched
    }

    fn system_paths(&mut self) -> Vec<String> {
        let files = self.files;
        let paths = self.system_paths.get_or_insert_with(|| {
            let listed = files.list(SYSTEM_CRONTABS_DIRECTORY, Credentials::shared_root());
            let names = listed.unwrap_or_default().into_iter();
            let others = names.map(|name| format!("{SYSTEM_CRONTABS_DIRECTORY}/{name}"));
            std::iter::once(SYSTEM_CRONTAB.to_owned())
                .chain(others)
                .collect()
        });
        paths.clone()
    }

    /// [`runs`] sur la crontab de ce chemin ; faux si elle est absente.
    fn runs_at(&mut self, path: &str, text: &str, user: Option<&str>) -> bool {
        let Some(ino) = self.read(path) else {
            return false;
        };
        let key = (ino, text.to_owned(), user.map(str::to_owned));
        if let Some(verdict) = self.verdicts.get(&key) {
            return *verdict;
        }
        let crontab = self.crontabs.get(&ino).map_or("", |crontab| crontab.text);
        let verdict = runs(crontab, text, user);
        self.verdicts.insert(key, verdict);
        verdict
    }

    /// Fichier désigné par un chemin, compté à sa première lecture ; `None` s'il est absent.
    fn read(&mut self, path: &str) -> Option<u64> {
        if let Some(ino) = self.paths.get(path) {
            return *ino;
        }
        let read = self.files.read_as_root(path);
        if let Some((ino, text)) = read {
            let crontab = self.crontabs.entry(ino).or_insert_with(|| Crontab {
                text,
                characters: text.chars().count() as u64,
            });
            (self.charge)(crontab.characters);
        }
        let ino = read.map(|(ino, _)| ino);
        self.paths.insert(path.to_owned(), ino);
        ino
    }

    /// Caractères réellement parcourus : chaque fichier compté une fois, puis examiné une fois par réponse.
    #[cfg(test)]
    pub(super) fn scanned_characters(&self) -> u64 {
        let size = |ino: &u64| {
            self.crontabs
                .get(ino)
                .map_or(0, |crontab| crontab.characters)
        };
        let counted: u64 = self
            .crontabs
            .values()
            .map(|crontab| crontab.characters)
            .sum();
        let examined: u64 = self.verdicts.keys().map(|(ino, _, _)| size(ino)).sum();
        counted + examined
    }
}

/// Vrai si une tâche de cette crontab lance une commande qui contient `text`. `user` : pour une crontab du système,
/// dont chaque tâche nomme son utilisateur, celui qui est attendu.
pub(super) fn runs(crontab: &str, text: &str, user: Option<&str>) -> bool {
    // Cherche d'abord le texte : presque toutes les lignes d'une crontab démesurée sont ainsi écartées sans analyse.
    let mut lines = crontab.split('\n').filter(|line| line.contains(text));
    !text.is_empty() && lines.any(|line| launches(trim(line), text, user))
}

/// `line` : ligne sans blancs autour.
fn launches(line: &str, text: &str, user: Option<&str>) -> bool {
    // `@reboot` : au démarrage de la machine seulement, donc jamais pendant la partie.
    if line.starts_with('#') || line.starts_with("@reboot") || is_setting(line) {
        return false;
    }
    let mut fields = line.split(is_white_space).filter(|field| !field.is_empty());
    let schedule_length = if line.starts_with('@') { 1 } else { 5 };
    for _ in 0..schedule_length {
        fields.next();
    }
    if user.is_some_and(|user| fields.next() != Some(user)) {
        return false;
    }
    let command: Vec<&str> = fields.collect();
    command.join(" ").contains(text)
}

/// Réglage `NOM=valeur`, que cron n'exécute pas.
fn is_setting(line: &str) -> bool {
    let Some((name, _)) = line.split_once('=') else {
        return false;
    };
    let name = name.trim_end_matches(is_white_space);
    let is_letter = |character: char| character.is_ascii_alphabetic() || character == '_';
    name.starts_with(is_letter)
        && name
            .chars()
            .all(|character| is_letter(character) || character.is_ascii_digit())
}
