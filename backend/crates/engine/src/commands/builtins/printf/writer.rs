use super::arguments;
use super::directive::{Directive, Size};
use super::numbers;
use crate::commands::CommandResult;
use crate::limits::MAX_OUTPUT_LENGTH;
use crate::shell::EscapeStyle;

/// Sortie de `printf` en cours d'écriture, et les arguments déjà employés.
pub(super) struct Writer<'v> {
    values: &'v [String],
    used: usize,
    output: String,
    length: u64,
    errors: Vec<String>,
    has_stopped: bool,
}

impl<'v> Writer<'v> {
    pub(super) fn new(values: &'v [String]) -> Self {
        Self {
            values,
            used: 0,
            output: String::new(),
            length: 0,
            errors: Vec::new(),
            has_stopped: false,
        }
    }

    pub(super) fn used(&self) -> usize {
        self.used
    }

    /// `\c`, une directive invalide, ou une sortie déjà trop longue : plus rien n'est écrit.
    pub(super) fn has_stopped(&self) -> bool {
        self.has_stopped
    }

    pub(super) fn into_result(self) -> CommandResult {
        let exit_code = u8::from(!self.errors.is_empty());
        CommandResult::new(self.output, self.errors.join("\n"), exit_code)
    }

    /// Écrit le modèle une fois.
    pub(super) fn write_format(&mut self, format: &str) {
        let mut rest = format;
        while let Some(character) = rest.chars().next() {
            if self.has_stopped {
                return;
            }
            if character == '\\' {
                if rest[1..].starts_with('c') {
                    self.has_stopped = true;
                    return;
                }
                let (escape, after) = rest.split_at(escape_length(rest));
                self.push(&EscapeStyle::PrintfFormat.decode(escape).text);
                rest = after;
                continue;
            }
            rest = &rest[character.len_utf8()..];
            if character != '%' {
                self.push(character.encode_utf8(&mut [0; 4]));
                continue;
            }
            let Some((directive, after)) = Directive::read(rest) else {
                let wrong: String = rest.chars().take(1).collect();
                let message = format!("bash: printf: `{wrong}': invalid format character");
                self.errors.push(message);
                self.has_stopped = true;
                return;
            };
            rest = after;
            self.write_directive(directive);
        }
    }

    fn write_directive(&mut self, directive: Directive) {
        if directive.conversion == '%' {
            self.push("%");
            return;
        }
        let mut flags = directive.flags;
        let mut width = match directive.width {
            Some(Size::FromArgument) => self.next_integer(),
            Some(Size::Written(width)) => i128::from(width),
            None => 0,
        };
        if width < 0 {
            flags.is_left = true;
            width = -width;
        }
        let width = u64::try_from(width)
            .unwrap_or(u64::MAX)
            .min(MAX_OUTPUT_LENGTH);
        let precision = match directive.precision {
            Some(Size::FromArgument) => u64::try_from(self.next_integer()).ok(),
            Some(Size::Written(precision)) => Some(precision),
            None => None,
        };
        let precision = precision.map(|precision| precision.min(MAX_OUTPUT_LENGTH));
        let argument = self.next().unwrap_or_default();
        let text = match directive.conversion {
            'b' | 'c' | 's' => self.text(directive.conversion, argument, precision),
            conversion @ ('d' | 'i' | 'o' | 'u' | 'x' | 'X') => {
                let read = arguments::integer(argument, !matches!(conversion, 'd' | 'i'));
                self.errors.extend(read.error);
                numbers::integer(conversion, read.value, flags, width, precision)
            }
            conversion => {
                let (number, error) = arguments::float(argument);
                self.errors.extend(error);
                numbers::float(conversion, number, flags, width, precision)
            }
        };
        let padding = width.saturating_sub(text.chars().count() as u64);
        let spaces = " ".repeat(usize::try_from(padding).unwrap_or(0));
        if flags.is_left {
            self.push(&text);
            self.push(&spaces);
        } else {
            self.push(&spaces);
            self.push(&text);
        }
        if self.length > MAX_OUTPUT_LENGTH {
            self.has_stopped = true;
        }
    }

    /// `%s`, `%b` (séquences `\n`… décodées) et `%c` (premier caractère).
    fn text(&mut self, conversion: char, argument: &str, precision: Option<u64>) -> String {
        let mut text = argument.to_owned();
        if conversion == 'b' {
            let decoded = EscapeStyle::Echo.decode(argument);
            self.has_stopped |= decoded.stops_output;
            text = decoded.text;
        }
        if conversion == 'c' {
            text = text.chars().take(1).collect();
        }
        match precision {
            Some(precision) => text
                .chars()
                .take(usize::try_from(precision).unwrap_or(usize::MAX))
                .collect(),
            None => text,
        }
    }

    fn next(&mut self) -> Option<&'v str> {
        let value = self.values.get(self.used)?;
        self.used += 1;
        Some(value)
    }

    /// Largeur ou précision `*`.
    fn next_integer(&mut self) -> i128 {
        let argument = self.next().unwrap_or_default();
        let read = arguments::integer(argument, false);
        self.errors.extend(read.error);
        read.value
    }

    fn push(&mut self, text: &str) {
        self.output.push_str(text);
        self.length += text.chars().count() as u64;
    }
}

/// Longueur en octets de la séquence `\…` qui commence `text` : jusqu'à trois chiffres octaux, `\x` et deux chiffres
/// hexadécimaux, ou un seul caractère.
fn escape_length(text: &str) -> usize {
    let after = &text[1..];
    let digits = |radix: u32, skipped: usize| {
        let rest = &after[skipped..];
        let count = rest.chars().take(if radix == 8 { 3 } else { 2 });
        skipped + count.take_while(|c| c.is_digit(radix)).count()
    };
    let length = match after.chars().next() {
        Some(c) if c.is_digit(8) => digits(8, 0),
        Some('x') => digits(16, 1),
        Some(c) => c.len_utf8(),
        None => 0,
    };
    1 + length
}
