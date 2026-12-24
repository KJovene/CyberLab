use std::cell::Cell;
use std::rc::Rc;

use super::{GROUP_PATH, PASSWD_PATH, UserDatabase};
use crate::text::WrittenLines;
use crate::vfs::{Vfs, WriteState};

/// Travail compté, en plus des caractères lus, pour chaque caractère d'une ligne découpée, pour cette ligne, et pour
/// chaque compte : ses champs sont copiés, puis triés. Une ligne vide n'est pas découpée.
const CHARACTER_COST: u64 = 5;
const LINE_COST: u64 = 8;
const ACCOUNT_COST: u64 = 40;

/// Derniers comptes lus sur une machine, gardés tant que ses deux fichiers de comptes n'ont pas changé.
///
/// Une `Cell`, car les relire ne change rien pour celui qui les demande : `&Host` suffit. Elle reste privée à la
/// machine, et rien n'en sort qu'un `Rc` : aucun emprunt ne peut entrer en conflit avec un autre. Vider la mémoire à
/// chaque accès modifiable au disque aurait été plus simple, mais presque toute commande écrit quelque part.
#[derive(Default)]
pub(in crate::world) struct UserCache(Cell<Option<CachedUsers>>);

#[derive(Clone)]
struct CachedUsers {
    /// États de `/etc/passwd` et de `/etc/group`. `None`, pour un fichier absent, vaut toujours un fichier vide.
    states: [Option<WriteState>; 2],
    users: Rc<UserDatabase>,
}

/// Copie qui garde les mêmes comptes, sans rien apprendre de ceux que l'autre lira ensuite.
impl Clone for UserCache {
    fn clone(&self) -> Self {
        let known = self.0.take();
        self.0.set(known.clone());
        Self(Cell::new(known))
    }
}

impl UserCache {
    /// Comptes décrits par les fichiers de `files`, toujours le disque de la même machine, et travail fait pour les
    /// obtenir, en caractères : aucun s'ils étaient gardés.
    pub(in crate::world) fn read(&self, files: &Vfs) -> (Rc<UserDatabase>, u64) {
        let [passwd, group] = [PASSWD_PATH, GROUP_PATH].map(|path| files.open_text(path));
        let states = [passwd.state, group.state];
        let known = self.0.take().filter(|known| known.states == states);
        let mut work = 0;
        let known = known.unwrap_or_else(|| {
            let (passwd, group) = (passwd.text, group.text);
            let users = Rc::new(UserDatabase::parse(passwd, group));
            let accounts = (users.users.len() + users.groups.len()) as u64;
            work = work_of(passwd) + work_of(group) + accounts * ACCOUNT_COST;
            CachedUsers { states, users }
        });
        let users = Rc::clone(&known.users);
        self.0.set(Some(known));
        (users, work)
    }
}

fn work_of(text: &str) -> u64 {
    let split = WrittenLines::of(text);
    let split = split.map(|(_, line)| line.len() as u64 * CHARACTER_COST + LINE_COST);
    text.len() as u64 + split.sum::<u64>()
}
