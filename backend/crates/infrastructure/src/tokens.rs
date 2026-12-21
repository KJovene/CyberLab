use cyberlab_application::domain::SessionToken;
use cyberlab_application::ports::{TechnicalError, TokenGenerator};

const TOKEN_BYTES: usize = 32;

/// Jetons de 32 octets tirés du générateur aléatoire du système, en hexadécimal.
#[derive(Debug, Clone, Copy, Default)]
pub struct RandomTokens;

impl TokenGenerator for RandomTokens {
    fn generate(&self) -> Result<SessionToken, TechnicalError> {
        let mut bytes = [0; TOKEN_BYTES];
        getrandom::fill(&mut bytes)
            .map_err(|error| TechnicalError::new("tirage d'un jeton", error))?;
        Ok(SessionToken::new(hex::encode(bytes)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chaque_jeton_est_different_et_fait_32_octets() {
        let tokens = [RandomTokens.generate(), RandomTokens.generate()].map(Result::unwrap);
        assert_ne!(tokens[0], tokens[1]);
        for token in tokens {
            assert_eq!(hex::decode(token.reveal()).unwrap().len(), TOKEN_BYTES);
        }
    }
}
