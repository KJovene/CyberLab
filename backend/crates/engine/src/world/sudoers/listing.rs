//! Texte de `sudo -l`.

use super::{SudoRule, Sudoers};

/// Travail compté pour chaque caractère écrit : les règles sont copiées morceau par morceau.
const WRITING_COST: u64 = 4;
/// Caractères copiés pour une unité, quand le texte est déjà écrit.
const COPIED_PER_UNIT: u64 = 4;

impl Sudoers {
    /// Réponse à `sudo -l`, écrite une seule fois. `charge` reçoit le travail fait, en caractères ; son erreur arrête la
    /// demande.
    pub fn listing<E>(&self, charge: impl FnOnce(u64) -> Result<(), E>) -> Result<&str, E> {
        let is_written = self.listing.get().is_some();
        let text = self.listing.get_or_init(|| self.write_listing());
        let length = text.len() as u64;
        charge(if is_written {
            length / COPIED_PER_UNIT
        } else {
            length * WRITING_COST
        })?;
        Ok(text)
    }

    fn write_listing(&self) -> String {
        let Self { user, machine, .. } = self;
        let mut text = String::new();
        if !self.defaults.is_empty() {
            let options = self.defaults.join(", ");
            text = format!("Matching Defaults entries for {user} on {machine}:\n    {options}\n\n");
        }
        text.push_str(&format!(
            "User {user} may run the following commands on {machine}:\n"
        ));
        for rule in &self.rules {
            write_rule(rule, &mut text);
        }
        text
    }
}

/// Une ligne par changement de parenthèse, et `NOPASSWD:` ou `PASSWD:` là où l'étiquette change.
fn write_rule(rule: &SudoRule, text: &mut String) {
    let mut previous: Option<String> = None;
    let mut is_passwordless = false;
    for grant in rule.grants() {
        let run_as = grant.run_as_text();
        // Le texte peut être long : il n'est comparé qu'une fois.
        let mut is_new_line = previous.as_ref() != Some(&run_as);
        for entry in grant.entries() {
            if is_new_line {
                let end = if previous.is_some() { "\n" } else { "" };
                text.push_str(&format!("{end}    {run_as} "));
                previous = Some(run_as.clone());
                is_passwordless = false;
                is_new_line = false;
            } else {
                text.push_str(", ");
            }
            if entry.is_passwordless() != is_passwordless {
                is_passwordless = entry.is_passwordless();
                text.push_str(if is_passwordless {
                    "NOPASSWD: "
                } else {
                    "PASSWD: "
                });
            }
            text.push_str(if entry.is_negated() { "!" } else { "" });
            text.push_str(entry.command());
        }
    }
    if previous.is_some() {
        text.push('\n');
    }
}
