use std::time::Duration;

use async_trait::async_trait;
use cyberlab_application::domain::PasswordHash;
use cyberlab_application::ports::{PasswordHasher, TechnicalError, VerificationError};
use scrypt::Params;
use subtle::ConstantTimeEq;
use unicode_normalization::UnicodeNormalization;

use crate::blocking::{BlockingLane, LaneError};

const LOG2_N: u8 = 14;
const R: u32 = 16;
const P: u32 = 1;
const KEY_BYTES: usize = 64;
/// Chaque calcul occupe un cœur et 32 Mo de mémoire.
const MAX_CONCURRENT: usize = 4;
/// Une connexion attend ainsi une à deux secondes au plus.
const MAX_QUEUED: usize = 64;
const MAX_WAIT: Duration = Duration::from_secs(5);

/// Empreintes `sel:clé` en hexadécimal, au format de l'application précédente (Better Auth).
pub struct ScryptPasswords {
    lane: BlockingLane,
}

impl Default for ScryptPasswords {
    fn default() -> Self {
        Self {
            lane: BlockingLane::new(MAX_CONCURRENT, MAX_QUEUED, MAX_WAIT),
        }
    }
}

#[async_trait]
impl PasswordHasher for ScryptPasswords {
    async fn verify(&self, password: &str, hash: &PasswordHash) -> Result<bool, VerificationError> {
        let failed = |error| TechnicalError::new("vérification d'un mot de passe", error);
        let (password, hash) = (password.to_owned(), hash.clone());
        let verification = self.lane.run(move || matches(&password, &hash)).await;
        match verification {
            Ok(result) => Ok(result.map_err(failed)?),
            Err(LaneError::Busy) => Err(VerificationError::Busy),
            Err(error @ LaneError::Crashed) => Err(failed(error.into()).into()),
        }
    }

    fn decoy(&self) -> PasswordHash {
        PasswordHash::new(format!("{}:{}", "0".repeat(32), "0".repeat(2 * KEY_BYTES)))
    }
}

fn matches(
    password: &str,
    hash: &PasswordHash,
) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
    let (salt, expected) = hash.as_str().split_once(':').ok_or("empreinte sans sel")?;
    let password: String = password.nfkc().collect();
    let mut key = [0; KEY_BYTES];
    // Le sel est utilisé sous sa forme de texte : il n'est pas décodé.
    scrypt::scrypt(
        password.as_bytes(),
        salt.as_bytes(),
        &Params::new(LOG2_N, R, P)?,
        &mut key,
    )?;
    Ok(hex::encode(key)
        .as_bytes()
        .ct_eq(expected.as_bytes())
        .into())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Empreinte écrite par l'application Next.js pour « Pâte-à-crêpes-① » (`backend/fixtures/legacy.db`).
    const LEGACY_HASH: &str = "707fd03e4ffc4a4e3df6b21150646b88:be40536f0485a2dec263959efb3646eeda8e6fb40480fb4e2dd5df2cccd216ae21c7cb92f378961f9b978b3085d2203e4348e073626faa7131c89f05f7175de3";

    async fn verify(password: &str, hash: PasswordHash) -> Result<bool, VerificationError> {
        ScryptPasswords::default().verify(password, &hash).await
    }

    #[tokio::test]
    async fn une_empreinte_existante_est_reconnue_apres_normalisation() {
        // « ① » devient « 1 », et « â » s'écrit en un ou deux caractères selon le clavier.
        for password in [
            "Pâte-à-crêpes-①",
            "Pâte-à-crêpes-1",
            "Pa\u{302}te-à-crêpes-①",
        ] {
            let is_correct = verify(password, PasswordHash::new(LEGACY_HASH)).await;
            assert!(is_correct.unwrap(), "{password}");
        }
        for password in ["pâte-à-crêpes-①", "Pate-a-crepes-1", ""] {
            let is_correct = verify(password, PasswordHash::new(LEGACY_HASH)).await;
            assert!(!is_correct.unwrap(), "{password}");
        }
    }

    #[tokio::test]
    async fn l_empreinte_sans_compte_a_la_forme_des_vraies_et_ne_reconnait_rien() {
        let decoy = ScryptPasswords::default().decoy();
        assert_eq!(decoy.as_str().len(), LEGACY_HASH.len());
        assert!(!verify("", decoy).await.unwrap());
    }

    #[tokio::test]
    async fn une_empreinte_abimee_est_signalee_sans_etre_montree() {
        let error = verify("x", PasswordHash::new("abimee")).await.unwrap_err();
        assert_eq!(
            error.to_string(),
            "vérification d'un mot de passe : empreinte sans sel"
        );
    }

    #[tokio::test]
    async fn un_afflux_de_connexions_est_refuse_au_lieu_d_attendre_sans_fin() {
        assert_eq!((MAX_CONCURRENT, MAX_QUEUED, MAX_WAIT.as_secs()), (4, 64, 5));
        let passwords = ScryptPasswords {
            lane: BlockingLane::new(0, 0, MAX_WAIT),
        };
        let refused = passwords.verify("x", &passwords.decoy()).await;
        assert!(matches!(refused, Err(VerificationError::Busy)));
    }
}
