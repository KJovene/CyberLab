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

/// Crontabs d'une machine, lues avec les droits de root le temps d'un examen. Chaque fichier n'est lu, et compté,
/// qu'une fois.
pub(super) struct CrontabReader<'a> {
    files: &'a Vfs,
    contents: BTreeMap<String, Option<&'a str>>,
    /// Reçoit le nombre de caractères de chaque fichier lu.
    charge: &'a mut dyn FnMut(u64),
}

impl<'a> CrontabReader<'a> {
    pub(super) fn new(files: &'a Vfs, charge: &'a mut dyn FnMut(u64)) -> Self {
        Self {
            files,
            contents: BTreeMap::new(),
            charge,
        }
    }

    /// Vrai si une tâche lance, pour `user`, une commande qui contient `text` : dans sa crontab, dans `/etc/crontab` ou
    /// dans un fichier de `/etc/cron.d`. Comme cron, lit tous ces fichiers, même si le premier suffit.
    pub(super) fn launches(&mut self, text: &str, user: &str) -> bool {
        let own = self.read(format!("{CRONTABS_DIRECTORY}/{user}"));
        let mut is_launched = own.is_some_and(|crontab| runs(crontab, text, None));
        let listed = self
            .files
            .list(SYSTEM_CRONTABS_DIRECTORY, &Credentials::root());
        let names = listed.unwrap_or_default().into_iter();
        let others = names.map(|name| format!("{SYSTEM_CRONTABS_DIRECTORY}/{name}"));
        for path in std::iter::once(SYSTEM_CRONTAB.to_owned()).chain(others) {
            let crontab = self.read(path);
            is_launched |= crontab.is_some_and(|crontab| runs(crontab, text, Some(user)));
        }
        is_launched
    }

    /// Contenu d'une crontab ; `None` si elle est absente.
    fn read(&mut self, path: String) -> Option<&'a str> {
        if let Some(content) = self.contents.get(&path) {
            return *content;
        }
        let content = self.files.read(&path, &Credentials::root()).ok();
        if let Some(content) = content {
            (self.charge)(content.chars().count() as u64);
        }
        self.contents.insert(path, content);
        content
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
