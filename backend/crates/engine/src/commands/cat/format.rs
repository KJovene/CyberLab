use crate::commands::CommandContext;
use crate::commands::text_output::TextOutput;
use crate::limits::Interruption;

/// Lignes mises en forme entre deux vérifications du budget.
const LINES_PER_CHECK: usize = 1024;

/// Présentation des lignes ; par défaut, le texte est affiché tel quel.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct LineStyle {
    pub(super) numbers_lines: bool,
    /// Seulement les lignes non vides : l'emporte sur `numbers_lines`.
    pub(super) numbers_filled_lines: bool,
    /// Une seule ligne vide à la suite.
    pub(super) squeezes_blank_lines: bool,
    /// `$` en fin de ligne.
    pub(super) shows_ends: bool,
    /// Tabulations en `^I`.
    pub(super) shows_tabs: bool,
    /// Autres octets non affichables en `^X` et `M-X`.
    pub(super) shows_invisible: bool,
}

/// Met des textes en forme à la suite ; la numérotation continue d'un texte à l'autre.
pub(super) struct Formatter {
    style: LineStyle,
    numbered_lines: u64,
    after_blank_line: bool,
}

impl Formatter {
    pub(super) fn new(style: LineStyle) -> Self {
        Self {
            style,
            numbered_lines: 0,
            after_blank_line: false,
        }
    }

    /// Ajoute un texte à la sortie, jusqu'à ce qu'elle soit pleine.
    pub(super) fn format(
        &mut self,
        text: &str,
        output: &mut TextOutput,
        context: &mut CommandContext<'_>,
    ) -> Result<(), Interruption> {
        if self.style == LineStyle::default() {
            output.add(text, context);
            return Ok(());
        }
        for (position, line) in text.split_inclusive('\n').enumerate() {
            if position % LINES_PER_CHECK == 0 {
                context.check_budget()?;
            }
            let shown = match line.strip_suffix('\n') {
                Some(line) => self.line(line, true),
                None => self.line(line, false),
            };
            if !shown.iter().all(|part| output.add(part, context)) {
                break;
            }
        }
        Ok(())
    }

    /// Une ligne telle qu'affichée : son numéro, son contenu et sa fin. `is_ended` : elle finit par un retour à la ligne
    /// (la dernière d'un texte peut ne pas en avoir).
    fn line(&mut self, line: &str, is_ended: bool) -> [String; 3] {
        let is_blank = line.is_empty();
        if self.style.squeezes_blank_lines && is_blank && self.after_blank_line {
            return Default::default();
        }
        self.after_blank_line = is_blank;
        let is_numbered = if self.style.numbers_filled_lines {
            !is_blank
        } else {
            self.style.numbers_lines
        };
        let number = if is_numbered {
            self.numbered_lines += 1;
            format!("{:>6}\t", self.numbered_lines)
        } else {
            String::new()
        };
        let end = match (is_ended, self.style.shows_ends) {
            (true, true) => "$\n",
            (true, false) => "\n",
            (false, _) => "",
        };
        [number, self.style.content(line), end.to_owned()]
    }
}

impl LineStyle {
    /// Contenu d'une ligne, sans sa fin.
    fn content(self, line: &str) -> String {
        let tab = if self.shows_tabs { "^I" } else { "\t" };
        if !self.shows_invisible {
            return line.replace('\t', tab);
        }
        let mut shown = String::with_capacity(line.len());
        for byte in line.bytes() {
            match byte {
                b'\t' => shown.push_str(tab),
                0x80.. => {
                    shown.push_str("M-");
                    push_visible(byte - 0x80, &mut shown);
                }
                _ => push_visible(byte, &mut shown),
            }
        }
        shown
    }
}

/// Octet de 0 à 127 : `^X` pour un caractère de contrôle, `^?` pour DEL.
fn push_visible(byte: u8, shown: &mut String) {
    match byte {
        0..0x20 => shown.extend(['^', char::from(byte + 0x40)]),
        0x7f => shown.push_str("^?"),
        _ => shown.push(char::from(byte)),
    }
}
