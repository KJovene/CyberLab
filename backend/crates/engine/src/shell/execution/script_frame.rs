use std::borrow::Cow;
use std::cell::Cell;

use crate::limits::{MAX_OUTPUT_LENGTH, cost};
use crate::text::{STOPS_PER_UNIT, cut, next_line};

/// Caractères gardés du nom d'un script dans ses messages : le plus long chemin possible. Le joueur choisit ce nom, et
/// il revient à chaque message.
const MAX_NAME_LENGTH: u64 = 4096;
/// Travail de remplacer le début d'une ligne, en plus de le recopier.
const REPLACED_COST: u64 = 2;
/// Début d'un message du shell.
const PREFIX: &str = "bash: ";

/// Script en cours d'exécution : où dire qu'une erreur s'est produite.
#[derive(Debug)]
pub(super) struct ScriptFrame<'n> {
    /// `None` pour un fichier lu par `source` à l'invite : ses messages restent ceux de bash.
    name: Option<&'n str>,
    /// Ligne de la commande en cours.
    line: Cell<u64>,
}

impl<'n> ScriptFrame<'n> {
    pub(super) fn new(name: Option<&'n str>) -> Self {
        Self {
            name: name.map(short_name),
            line: Cell::new(0),
        }
    }

    pub(super) fn go_to(&self, line: u64) {
        self.line.set(line);
    }

    /// Message du shell (`bash: …`) tel qu'un script l'affiche : `./x.sh: line 3: …`. Un message de CyberLab reçoit le
    /// même début ; les conseils qui le suivent, non. Le texte s'arrête quand il est de toute façon trop long à montrer.
    /// Ajoute à `work` le travail de chercher ses lignes et de les recopier.
    pub(super) fn situate<'m>(&self, message: &'m str, work: &mut u64) -> Cow<'m, str> {
        let Some(name) = self.name else {
            return Cow::Borrowed(message);
        };
        let place = format!("{name}: line {}: ", self.line.get());
        let mut situated = if message.starts_with("(CyberLab)") {
            place.clone()
        } else {
            String::new()
        };
        let (mut copied, mut read) = (0, message.len());
        let (mut lines, mut stops, mut replaced) = (0, 0, 0);
        // Seul le début d'une ligne compte : un long texte cité n'est lu qu'une fois.
        let mut line_start = Some(0);
        let mut next_count = MAX_OUTPUT_LENGTH;
        while let Some(start) = line_start {
            if situated.len() as u64 > next_count {
                *work += cost::measured(situated.len());
                let characters = situated.chars().count() as u64;
                if characters > MAX_OUTPUT_LENGTH {
                    read = start;
                    copied = message.len();
                    break;
                }
                let room = MAX_OUTPUT_LENGTH - characters;
                next_count = situated.len() as u64 + room.max(MAX_OUTPUT_LENGTH / 4);
            }
            lines += 1;
            if message.as_bytes()[start..].starts_with(PREFIX.as_bytes()) {
                situated.push_str(&message[copied..start]);
                situated.push_str(&place);
                copied = start + PREFIX.len();
                replaced += 1;
            }
            line_start = next_line(message, start, &mut stops);
        }
        *work += cost::checked(read) + cost::measured(read);
        *work += (4 * lines + stops) / STOPS_PER_UNIT + replaced * REPLACED_COST;
        if situated.is_empty() {
            return Cow::Borrowed(message);
        }
        situated.push_str(&message[copied..]);
        *work += cost::measured(situated.len());
        Cow::Owned(situated)
    }
}

/// Nom d'un script tel que ses messages le citent.
pub(super) fn short_name(name: &str) -> &str {
    cut(name, MAX_NAME_LENGTH).unwrap_or(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chaque_message_du_shell_recoit_le_nom_et_la_ligne() {
        let frame = ScriptFrame::new(Some("./x.sh"));
        frame.go_to(3);
        for (message, expected) in [
            (
                "bash: a\nbash: b\n(CyberLab) c",
                "./x.sh: line 3: a\n./x.sh: line 3: b\n(CyberLab) c",
            ),
            ("(CyberLab) a\nb", "./x.sh: line 3: (CyberLab) a\nb"),
            ("cat: bash: a\n", "cat: bash: a\n"),
            (
                "bash: bash: a\rbash: \u{2028}bash: \u{2029}bash: b\n",
                "./x.sh: line 3: bash: a\r./x.sh: line 3: \u{2028}./x.sh: line 3: \u{2029}./x.sh: line 3: b\n",
            ),
            ("", ""),
            (
                "a…\u{2028}bash: b\r\nbash: c",
                "a…\u{2028}./x.sh: line 3: b\r\n./x.sh: line 3: c",
            ),
        ] {
            assert_eq!(frame.situate(message, &mut 0), expected);
        }
        let of_prompt = ScriptFrame::new(None);
        assert_eq!(of_prompt.situate("bash: a", &mut 0), "bash: a");
    }

    /// `€` commence comme U+2028 : la recherche s'y arrête aussi.
    #[test]
    fn chaque_arret_de_la_recherche_d_une_ligne_compte() {
        let frame = ScriptFrame::new(Some("./x.sh"));
        for (piece, work) in [
            ("a", 41 + 8),
            ("é", 83 + 16),
            ("€", 125 + 25 + 200),
            ("\n", 41 + 8 + 1000),
            ("\u{2028}", 125 + 25 + 1000),
        ] {
            let mut done = 0;
            frame.situate(&piece.repeat(1000), &mut done);
            assert_eq!(done, work, "{piece:?}");
        }
        // À l'invite, un message reste tel quel : rien n'y est cherché.
        let mut done = 0;
        ScriptFrame::new(None).situate(&"€\n".repeat(1000), &mut done);
        assert_eq!(done, 0);
    }

    /// Un long nom à chaque ligne : le texte entier ferait 2 Go.
    #[test]
    fn un_message_trop_long_a_montrer_n_est_pas_ecrit_en_entier() {
        let name = "é".repeat(4000);
        let frame = ScriptFrame::new(Some(&name));
        let mut work = 0;
        let message = "bash: \n".repeat(250_000);
        let situated = frame.situate(&message, &mut work);
        assert!(situated.chars().count() as u64 > MAX_OUTPUT_LENGTH);
        assert!(situated.len() < 3_000_000, "{}", situated.len());
        assert!(work < 100_000, "{work}");
    }
}
