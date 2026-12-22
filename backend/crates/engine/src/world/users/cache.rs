use std::cell::Cell;
use std::rc::Rc;

use super::{GROUP_PATH, PASSWD_PATH, UserDatabase};
use crate::vfs::{FinalLink, Vfs, WriteState};

/// Derniers comptes lus sur une machine, gardés tant que ses deux fichiers de comptes n'ont pas changé.
///
/// Une `Cell`, car les relire ne change rien pour celui qui les demande : `&Host` suffit. Elle reste privée à la
/// machine, et rien n'en sort qu'un `Rc` : aucun emprunt ne peut entrer en conflit avec un autre. Vider la mémoire à
/// chaque accès modifiable au disque aurait été plus simple, mais presque toute commande écrit quelque part.
#[derive(Default)]
pub(in crate::world) struct UserCache(Cell<Option<CachedUsers>>);

struct CachedUsers {
    /// États de `/etc/passwd` et de `/etc/group`. `None`, pour un fichier absent, vaut toujours un fichier vide.
    states: [Option<WriteState>; 2],
    users: Rc<UserDatabase>,
}

impl UserCache {
    /// Comptes décrits par les fichiers de `files`, toujours le disque de la même machine, et caractères lus pour les
    /// obtenir : aucun s'ils étaient gardés.
    pub(in crate::world) fn read(&self, files: &Vfs) -> (Rc<UserDatabase>, u64) {
        let found = [PASSWD_PATH, GROUP_PATH]
            .map(|path| files.state_and_text(path, FinalLink::Follow).unzip());
        let [(passwd_state, passwd), (group_state, group)] = found;
        let states = [passwd_state, group_state];
        let known = self.0.take().filter(|known| known.states == states);
        let mut characters = 0;
        let known = known.unwrap_or_else(|| {
            let (passwd, group) = (passwd.unwrap_or_default(), group.unwrap_or_default());
            characters = (passwd.len() + group.len()) as u64;
            CachedUsers {
                states,
                users: Rc::new(UserDatabase::parse(passwd, group)),
            }
        });
        let users = Rc::clone(&known.users);
        self.0.set(Some(known));
        (users, characters)
    }
}
