//! `/etc/shadow` : des empreintes de mots de passe factices, au format yescrypt.

use super::accounts::Account;
use super::users::{UserDatabase, is_system_user};

const ALPHABET: &[u8; 64] = b"./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const SALT_LENGTH: usize = 22;
const HASH_LENGTH: usize = 43;
/// Jour du dernier changement de mot de passe, compté depuis 1970 : fixe, comme le reste du monde.
const LAST_CHANGE: u32 = 20432;

/// Une ligne par utilisateur. Un utilisateur du système n'a pas de mot de passe, sauf root s'il a un compte.
pub(super) fn shadow_file(users: &UserDatabase, accounts: &[Account]) -> String {
    let line = |name: &str| {
        let mut accounts = accounts.iter();
        let account = accounts
            .find(|account| account.user() == name && (account.is_root() || !is_system_user(name)));
        let hash = account.map_or("*".to_owned(), hash_of);
        format!("{name}:{hash}:{LAST_CHANGE}:0:99999:7:::\n")
    };
    users.user_names().map(line).collect()
}

/// Empreinte toujours identique pour un même compte, sans valeur cryptographique ; `!` pour un compte verrouillé.
fn hash_of(account: &Account) -> String {
    let Some(password) = account.password() else {
        return "!".to_owned();
    };
    let user = account.user();
    let salt = scramble(&format!("sel:{user}"), SALT_LENGTH);
    let hash = scramble(&format!("{user}:{password}"), HASH_LENGTH);
    format!("$y$j9T${salt}${hash}")
}

/// `length` caractères tirés de `seed` par FNV-1a. D'un emoji, seule la première unité UTF-16 compte, comme dans le
/// moteur TypeScript.
fn scramble(seed: &str, length: usize) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    let mut next = |index| {
        for character in format!("{seed}:{index}").chars() {
            let unit = character.encode_utf16(&mut [0; 2])[0];
            hash = (hash ^ u32::from(unit)).wrapping_mul(0x0100_0193);
        }
        char::from(ALPHABET[(hash % 64) as usize])
    };
    (0..length).map(&mut next).collect()
}
