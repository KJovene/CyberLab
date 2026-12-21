//! Fichiers de comptes des applications des missions.

use cyberlab_engine::text::trim;

/// Compte d'un fichier `utilisateur:mot de passe`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Account<'a> {
    pub(crate) user: &'a str,
    pub(crate) password: &'a str,
}

impl Account<'_> {
    /// Un mot de passe vide désactive le compte.
    pub(crate) fn accepts(&self, user: &str, password: &str) -> bool {
        !password.is_empty() && self.user == user && self.password == password
    }
}

/// Lit un fichier de comptes, un par ligne ; les lignes vides, mal formées ou qui commencent par `#` sont
/// ignorées.
pub(crate) fn parse_accounts(text: &str) -> impl Iterator<Item = Account<'_>> {
    let lines = text.split('\n').map(trim);
    lines
        .filter(|line| !line.starts_with('#'))
        .filter_map(|line| line.split_once(':'))
        .map(|(user, password)| Account {
            user: trim(user),
            password: trim(password),
        })
        .filter(|account| !account.user.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lit_un_compte_par_ligne_blancs_retires() {
        let text = "# comptes\n\n admin : S3cret! \r\nvide:\nsans-deux-points\n:orphelin\na:b:c";
        let accounts: Vec<(&str, &str)> = parse_accounts(text)
            .map(|account| (account.user, account.password))
            .collect();
        let expected = [("admin", "S3cret!"), ("vide", ""), ("a", "b:c")];
        assert_eq!(accounts, expected);
    }

    #[test]
    fn un_mot_de_passe_vide_desactive_le_compte() {
        let [disabled, active] = [
            Account {
                user: "a",
                password: "",
            },
            Account {
                user: "a",
                password: "x",
            },
        ];
        assert!(!disabled.accepts("a", ""));
        assert!(active.accepts("a", "x"));
        assert!(!active.accepts("A", "x") && !active.accepts("a", "X"));
    }
}
