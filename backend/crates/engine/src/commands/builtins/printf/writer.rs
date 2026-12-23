use std::borrow::Cow;
use std::mem;

use super::arguments;
use super::directive::{Directive, Size};
use super::numbers;
use crate::commands::CommandResult;
use crate::limits::{MAX_OUTPUT_LENGTH, cost};
use crate::shell::EscapeStyle;
use crate::text::cut;

/// Sortie de `printf` en cours d'écriture, et les arguments déjà employés.
pub(super) struct Writer<'v> {
    values: &'v [String],
    used: usize,
    output: String,
    length: u64,
    errors: Vec<String>,
    has_stopped: bool,
    /// Travail fait depuis [`Writer::take_work`].
    work: u64,
}

/// Travail de trouver une séquence ou une directive, en plus du texte qui la précède.
const SPECIAL_COST: u64 = 8;
/// Travail d'écrire une directive, en plus de son argument et de son texte ; de garder un message.
const DIRECTIVE_COST: u64 = 16;
const ERROR_COST: u64 = 32;

impl<'v> Writer<'v> {
    pub(super) fn new(values: &'v [String]) -> Self {
        Self {
            values,
            used: 0,
            output: String::new(),
            length: 0,
            errors: Vec::new(),
            has_stopped: false,
            work: 0,
        }
    }

    /// Travail fait depuis le dernier appel, en caractères : la référence ne le compte pas.
    pub(super) fn take_work(&mut self) -> u64 {
        mem::take(&mut self.work)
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
        while !self.has_stopped {
            let special = rest.bytes().position(|byte| matches!(byte, b'\\' | b'%'));
            let (text, special) = rest.split_at(special.unwrap_or(rest.len()));
            self.work += SPECIAL_COST + cost::searched(text.len());
            self.push(text);
            rest = special;
            if rest.is_empty() {
                return;
            }
            if rest.starts_with('\\') {
                if rest[1..].starts_with('c') {
                    self.has_stopped = true;
                    return;
                }
                let (escape, after) = rest.split_at(escape_length(rest));
                self.push(&EscapeStyle::PrintfFormat.decode(escape).text);
                rest = after;
                continue;
            }
            rest = &rest[1..];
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
        self.work += DIRECTIVE_COST;
        let text: Cow<'_, str> = match directive.conversion {
            's' => shortened(argument, precision).into(),
            'c' => shortened(
                argument,
                precision.map_or(Some(1), |most| Some(most.min(1))),
            )
            .into(),
            'b' => {
                self.work += EscapeStyle::cost_of_decoding(argument);
                let decoded = EscapeStyle::Echo.decode(argument);
                self.has_stopped |= decoded.stops_output;
                shortened(&decoded.text, precision).to_owned().into()
            }
            conversion @ ('d' | 'i' | 'o' | 'u' | 'x' | 'X') => {
                let read = arguments::integer(argument, !matches!(conversion, 'd' | 'i'));
                self.work += cost::trimmed_number(argument);
                self.refuse(read.error);
                numbers::integer(conversion, read.value, flags, width, precision).into()
            }
            conversion => {
                let (number, error) = arguments::float(argument);
                self.refuse(error);
                self.work += numbers::cost_of_float(conversion, number, precision);
                self.work += cost::read(argument.len());
                numbers::float(conversion, number, flags, width, precision).into()
            }
        };
        self.work += 3 * cost::measured(text.len()) + cost::measured(width as usize);
        let characters = text.chars().count() as u64;
        let padding = width.saturating_sub(characters);
        let spaces = " ".repeat(usize::try_from(padding).unwrap_or(0));
        let (first, last) = if flags.is_left {
            (&*text, &*spaces)
        } else {
            (&*spaces, &*text)
        };
        self.output.push_str(first);
        self.output.push_str(last);
        self.length += characters + padding;
        if self.length > MAX_OUTPUT_LENGTH {
            self.has_stopped = true;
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
        self.work += cost::trimmed_number(argument);
        self.refuse(read.error);
        read.value
    }

    /// Garde le message d'un argument invalide, s'il y en a un.
    fn refuse(&mut self, error: Option<String>) {
        if let Some(error) = error {
            self.work += ERROR_COST + cost::searched(error.len());
            self.errors.push(error);
        }
    }

    fn push(&mut self, text: &str) {
        self.output.push_str(text);
        self.length += text.chars().count() as u64;
    }
}

/// Début de `text`, de `most` caractères au plus.
fn shortened(text: &str, most: Option<u64>) -> &str {
    most.and_then(|most| cut(text, most)).unwrap_or(text)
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
