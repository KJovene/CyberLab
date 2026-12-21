use std::fmt;
use std::time::Duration;

use sha2::{Digest, Sha256};

use super::{Timestamp, UserId};

const DAY: Duration = Duration::from_secs(24 * 60 * 60);

/// Durée d'une session depuis sa création ou sa dernière prolongation.
pub const SESSION_LIFETIME: Duration = Duration::from_secs(7 * DAY.as_secs());

/// Session ouverte.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Session {
    pub user_id: UserId,
    pub expires_at: Timestamp,
}

impl Session {
    pub fn opened(user_id: UserId, now: Timestamp) -> Self {
        Self {
            user_id,
            expires_at: now.plus(SESSION_LIFETIME),
        }
    }

    pub fn is_expired(&self, now: Timestamp) -> bool {
        self.expires_at < now
    }

    /// Session prolongée ; `None` si elle l'a déjà été depuis moins d'un jour.
    pub fn renewed(&self, now: Timestamp) -> Option<Self> {
        let last_renewal = self.expires_at.minus(SESSION_LIFETIME);
        (last_renewal.plus(DAY) <= now).then(|| Self::opened(self.user_id.clone(), now))
    }
}

/// Jeton remis au navigateur. Il vaut une connexion : il n'est ni enregistré, ni écrit dans un journal
/// d'exécution.
#[derive(Clone, PartialEq, Eq)]
pub struct SessionToken(String);

impl SessionToken {
    pub fn new(token: impl Into<String>) -> Self {
        Self(token.into())
    }

    /// Valeur à mettre dans le cookie.
    pub fn reveal(&self) -> &str {
        &self.0
    }

    pub fn digest(&self) -> TokenDigest {
        TokenDigest(hex::encode(Sha256::digest(&self.0)))
    }
}

impl fmt::Debug for SessionToken {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("SessionToken(…)")
    }
}

/// Empreinte SHA-256 d'un jeton, en hexadécimal : tout ce que la base en connaît.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct TokenDigest(String);

impl TokenDigest {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: Timestamp = Timestamp::from_ms(1_796_736_720_000);
    const MS: Duration = Duration::from_millis(1);

    #[test]
    fn une_session_dure_sept_jours() {
        let session = Session::opened(UserId::new("alice"), NOW);
        let end = NOW.plus(7 * DAY);
        assert_eq!(session.expires_at, end);
        assert!(!session.is_expired(end));
        assert!(session.is_expired(end.plus(MS)));
    }

    #[test]
    fn une_session_n_est_prolongee_qu_une_fois_par_jour() {
        let session = Session::opened(UserId::new("alice"), NOW);
        let next_day = NOW.plus(DAY);
        assert_eq!(session.renewed(next_day.minus(MS)), None);
        let renewed = session.renewed(next_day).unwrap();
        assert_eq!(renewed, Session::opened(UserId::new("alice"), next_day));
        assert_eq!(renewed.renewed(next_day), None);
    }

    #[test]
    fn l_empreinte_est_le_sha_256_du_jeton() {
        assert_eq!(
            SessionToken::new("abc").digest().as_str(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn ni_le_jeton_ni_l_empreinte_d_un_mot_de_passe_ne_s_affichent() {
        let hash = crate::domain::PasswordHash::new("secret");
        let shown = format!("{:?} {hash:?}", SessionToken::new("secret"));
        assert!(!shown.contains("secret"), "{shown}");
    }
}
