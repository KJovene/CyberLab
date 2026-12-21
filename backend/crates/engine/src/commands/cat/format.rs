use crate::limits::{Interruption, LineLimits};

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
    output: String,
    numbered_lines: u64,
    after_blank_line: bool,
}

impl Formatter {
    pub(super) fn new(style: LineStyle) -> Self {
        Self {
            style,
            output: String::new(),
            numbered_lines: 0,
            after_blank_line: false,
        }
    }

    pub(super) fn output(&self) -> &str {
        &self.output
    }

    pub(super) fn into_output(self) -> String {
        self.output
    }

    pub(super) fn append(
        &mut self,
        text: &str,
        limits: &LineLimits<'_>,
    ) -> Result<(), Interruption> {
        if self.style == LineStyle::default() {
            self.output.push_str(text);
            return Ok(());
        }
        for (position, line) in text.split_inclusive('\n').enumerate() {
            if position % LINES_PER_CHECK == 0 {
                limits.check_budget()?;
            }
            match line.strip_suffix('\n') {
                Some(line) => self.append_line(line, true),
                None => self.append_line(line, false),
            }
        }
        Ok(())
    }

    /// `is_ended` : la ligne finit par un retour à la ligne (la dernière d'un texte peut ne pas en avoir).
    fn append_line(&mut self, line: &str, is_ended: bool) {
        let is_blank = line.is_empty();
        if self.style.squeezes_blank_lines && is_blank && self.after_blank_line {
            return;
        }
        self.after_blank_line = is_blank;
        let is_numbered = if self.style.numbers_filled_lines {
            !is_blank
        } else {
            self.style.numbers_lines
        };
        if is_numbered {
            self.numbered_lines += 1;
            let number = format!("{:>6}\t", self.numbered_lines);
            self.output.push_str(&number);
        }
        self.append_content(line);
        if is_ended {
            self.output
                .push_str(if self.style.shows_ends { "$\n" } else { "\n" });
        }
    }

    fn append_content(&mut self, line: &str) {
        let tab = if self.style.shows_tabs { "^I" } else { "\t" };
        if !self.style.shows_invisible {
            self.output.push_str(&line.replace('\t', tab));
            return;
        }
        for byte in line.bytes() {
            match byte {
                b'\t' => self.output.push_str(tab),
                0x80.. => {
                    self.output.push_str("M-");
                    self.append_visible(byte - 0x80);
                }
                _ => self.append_visible(byte),
            }
        }
    }

    /// Octet de 0 à 127 : `^X` pour un caractère de contrôle, `^?` pour DEL.
    fn append_visible(&mut self, byte: u8) {
        match byte {
            0..0x20 => self.output.extend(['^', char::from(byte + 0x40)]),
            0x7f => self.output.push_str("^?"),
            _ => self.output.push(char::from(byte)),
        }
    }
}
