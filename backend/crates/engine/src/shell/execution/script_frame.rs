use std::borrow::Cow;
use std::cell::Cell;

use crate::limits::cost;
use crate::text::cut;

/// Caractères gardés du nom d'un script dans ses messages : le plus long chemin possible. Le joueur choisit ce nom, et
/// il revient à chaque message.
const MAX_NAME_LENGTH: u64 = 4096;
/// Début d'un message du shell.
const PREFIX: &str = "bash: ";
/// Arrêts de la recherche d'une fin de ligne, pour une unité de travail. Une ligne en vaut quatre de plus.
const STOPS_PER_UNIT: u64 = 5;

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
    /// Rend aussi le travail de chercher ses lignes.
    pub(super) fn situate<'m>(&self, message: &'m str) -> (Cow<'m, str>, u64) {
        let Some(name) = self.name else {
            return (Cow::Borrowed(message), 0);
        };
        let place = format!("{name}: line {}: ", self.line.get());
        let mut situated = if message.starts_with("(CyberLab)") {
            place.clone()
        } else {
            String::new()
        };
        let mut copied = 0;
        let mut lines = 0;
        let mut stops = 0;
        // Seul le début d'une ligne compte : un long texte cité n'est lu qu'une fois.
        let mut line_start = Some(0);
        while let Some(start) = line_start {
            lines += 1;
            if message.as_bytes()[start..].starts_with(PREFIX.as_bytes()) {
                situated.push_str(&message[copied..start]);
                situated.push_str(&place);
                copied = start + PREFIX.len();
            }
            line_start = next_line(message, start, &mut stops);
        }
        let read = cost::checked(message.len()) + cost::measured(message.len());
        let work = read + (4 * lines + stops) / STOPS_PER_UNIT;
        if situated.is_empty() {
            return (Cow::Borrowed(message), work);
        }
        situated.push_str(&message[copied..]);
        (Cow::Owned(situated), work)
    }
}

/// Nom d'un script tel que ses messages le citent.
pub(super) fn short_name(name: &str) -> &str {
    cut(name, MAX_NAME_LENGTH).unwrap_or(name)
}

/// Début de la ligne qui suit celle où est `start`. U+2028 et U+2029 finissent aussi une ligne. Ajoute à `stops` les arrêts
/// de la recherche, sur une fin de ligne ou sur un caractère qui y ressemble (`€`).
fn next_line(text: &str, start: usize, stops: &mut u64) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut start = start;
    loop {
        let end = bytes[start..]
            .iter()
            .position(|byte| LINE_ENDS[usize::from(*byte)])?;
        let end = start + end;
        *stops += 1;
        if bytes[end] != WIDE {
            return Some(end + 1);
        }
        start = end + 3;
        if bytes[end + 1] == 0x80 && matches!(bytes[end + 2], 0xa8 | 0xa9) {
            return Some(start);
        }
    }
}

/// Premier des trois octets de U+2028, de U+2029 et de `€`.
const WIDE: u8 = 0xe2;

/// Octets qui finissent une ligne, ou commencent un caractère qui peut le faire.
const LINE_ENDS: [bool; 256] = {
    let mut ends = [false; 256];
    ends[b'\n' as usize] = true;
    ends[b'\r' as usize] = true;
    ends[WIDE as usize] = true;
    ends
};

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
            (
                "a…\u{2028}bash: b\r\nbash: c",
                "a…\u{2028}./x.sh: line 3: b\r\n./x.sh: line 3: c",
            ),
        ] {
            assert_eq!(frame.situate(message).0, expected);
        }
        let of_prompt = ScriptFrame::new(None);
        assert_eq!(of_prompt.situate("bash: a").0, "bash: a");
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
            assert_eq!(frame.situate(&piece.repeat(1000)).1, work, "{piece:?}");
        }
        // À l'invite, un message reste tel quel : rien n'y est cherché.
        assert_eq!(ScriptFrame::new(None).situate(&"€\n".repeat(1000)).1, 0);
    }
}
