use std::collections::BTreeMap;

/// Durée pendant laquelle `sudo` ne redemande pas le mot de passe.
const VALIDITY_MS: i64 = 15 * 60 * 1_000;

/// Dernières authentifications de `sudo` dans un shell, par numéro d'utilisateur : chacun a la sienne.
#[derive(Debug, Clone, Default)]
pub(crate) struct Authentications(BTreeMap<u32, i64>);

impl Authentications {
    /// Vrai pendant moins de 15 minutes après la dernière.
    pub(crate) fn is_valid(&self, uid: u32, now_ms: i64) -> bool {
        let at_ms = self.0.get(&uid);
        at_ms.is_some_and(|at_ms| (0..VALIDITY_MS).contains(&now_ms.saturating_sub(*at_ms)))
    }

    pub(crate) fn renew(&mut self, uid: u32, now_ms: i64) {
        self.0.insert(uid, now_ms);
    }

    pub(crate) fn forget(&mut self, uid: u32) {
        self.0.remove(&uid);
    }
}

#[cfg(test)]
mod tests {
    use super::Authentications;

    #[test]
    fn une_authentification_vaut_jusqu_a_899_999_millisecondes() {
        let mut authentications = Authentications::default();
        authentications.renew(1000, 5_000);
        for (now_ms, is_valid) in [
            (4_999, false),
            (5_000, true),
            (904_999, true),
            (905_000, false),
        ] {
            assert_eq!(authentications.is_valid(1000, now_ms), is_valid, "{now_ms}");
        }
        assert!(!authentications.is_valid(0, 5_000));
        authentications.forget(1000);
        assert!(!authentications.is_valid(1000, 5_000));
    }
}
