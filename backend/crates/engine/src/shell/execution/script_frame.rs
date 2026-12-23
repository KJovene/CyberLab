use std::borrow::Cow;
use std::cell::Cell;

use crate::text::cut;

/// Caractères gardés du nom d'un script dans ses messages : le plus long chemin possible. Le joueur choisit ce nom, et
/// il revient à chaque message.
const MAX_NAME_LENGTH: u64 = 4096;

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
    /// même début ; les conseils qui le suivent, non.
    pub(super) fn situate<'m>(&self, message: &'m str) -> Cow<'m, str> {
        let Some(name) = self.name else {
            return Cow::Borrowed(message);
        };
        let place = format!("{name}: line {}: ", self.line.get());
        let mut situated = if message.starts_with("(CyberLab)") {
            place.clone()
        } else {
            String::new()
        };
        let mut copied = 0;
        for (start, prefix) in message.match_indices("bash: ") {
            if !message[..start].chars().next_back().is_none_or(is_line_end) {
                continue;
            }
            situated.push_str(&message[copied..start]);
            situated.push_str(&place);
            copied = start + prefix.len();
        }
        if situated.is_empty() {
            return Cow::Borrowed(message);
        }
        situated.push_str(&message[copied..]);
        Cow::Owned(situated)
    }
}

/// Nom d'un script tel que ses messages le citent.
pub(super) fn short_name(name: &str) -> &str {
    cut(name, MAX_NAME_LENGTH).unwrap_or(name)
}

fn is_line_end(character: char) -> bool {
    matches!(character, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

#[cfg(test)]
mod tests {
    use super::ScriptFrame;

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
        ] {
            assert_eq!(frame.situate(message), expected);
        }
        let of_prompt = ScriptFrame::new(None);
        assert_eq!(of_prompt.situate("bash: a"), "bash: a");
    }
}
