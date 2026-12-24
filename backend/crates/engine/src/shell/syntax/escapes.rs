use crate::limits::cost;
use crate::text::byte_position;

/// Écritures où une barre oblique inverse annonce un caractère spécial, chacune avec ses règles.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum EscapeStyle {
    /// `$'…'` : aussi `\'`, `\"`, `\?`, octal `\nnn` et `\cX`.
    AnsiQuotes,
    /// `echo -e` et `%b` de `printf` : octal `\0nnn`, et `\c` arrête toute la sortie.
    Echo,
    /// Format de `printf` : aussi `\"` et octal `\nnn`.
    PrintfFormat,
}

/// Travail de décoder une lettre (`\n`), en dixièmes de caractère comme les suivants.
const LETTER_TENTHS: u64 = 5;
/// Travail de recopier un `\` qui n'annonce rien.
const UNKNOWN_TENTHS: u64 = 7;
/// Travail d'y chercher en vain les chiffres d'un nombre (`\xg`).
const NO_DIGIT_TENTHS: u64 = 9;
/// Travail de recopier un octet d'un court texte ordinaire, puis un texte plus long.
const BYTE_TENTHS: u64 = 2;
const LONG_TENTHS: u64 = 20;

/// Travail de décoder une séquence de `length` octets, `\` compris, qui n'est pas une lettre.
fn cost_of_escape(length: usize) -> u64 {
    12 + 3 * (length as u64).saturating_sub(2)
}

/// Un texte ordinaire est souvent court : ses premiers octets sont recopiés un à un.
const SHORT: usize = 4;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Decoded {
    pub(crate) text: String,
    /// `\c` rencontré : rien ne doit être affiché après `text`.
    pub(crate) stops_output: bool,
    /// Travail fait, en caractères : ce qui sépare les séquences est recopié d'un bloc.
    pub(crate) work: u64,
}

impl EscapeStyle {
    pub(crate) fn decode(self, text: &str) -> Decoded {
        let bytes = text.as_bytes();
        let mut decoded = Decoding::default();
        let mut stops_output = false;
        let mut tenths = 0;
        let mut read = 0;
        while let Some(byte) = bytes.get(read) {
            if *byte != b'\\' {
                let end = decoded.copy_plain(text, read, &mut tenths);
                read = end;
                continue;
            }
            let following = &text[read + 1..];
            let escaped = following.bytes().next();
            if self == Self::Echo && escaped == Some(b'c') {
                stops_output = true;
                break;
            }
            if let Some(special) = escaped.and_then(letter) {
                decoded.push_byte(special);
                tenths += LETTER_TENTHS;
                read += 2;
                continue;
            }
            // Dans `echo -e`, seuls ceux-ci commencent un nombre : le savoir évite une recherche vaine.
            let is_number = matches!(escaped, Some(b'0' | b'x' | b'u' | b'U'));
            if is_number || self != Self::Echo {
                if let Some((special, length)) = self.special(following) {
                    decoded.push(special);
                    tenths += cost_of_escape(1 + length);
                    read += 1 + length;
                    continue;
                }
                tenths += NO_DIGIT_TENTHS;
            }
            // Rien n'est annoncé : ce qui suit est du texte ordinaire.
            decoded.push_byte(b'\\');
            tenths += UNKNOWN_TENTHS;
            read += 1;
        }
        Decoded {
            text: decoded.finish(),
            stops_output,
            work: cost::scanned(text.len()) + tenths / 10,
        }
    }

    /// Caractère qu'annonce `\` devant `following`, et nombre d'octets lus après ce `\` ; `None` si ce n'est pas une
    /// séquence.
    pub(crate) fn special(self, following: &str) -> Option<(char, usize)> {
        let (escaped, digits) = following.as_bytes().split_first()?;
        if let Some(special) = letter(*escaped) {
            return Some((char::from(special), 1));
        }
        let (special, read) = match escaped {
            b'\'' | b'?' if self == Self::AnsiQuotes => (char::from(*escaped), 0),
            b'"' if self != Self::Echo => ('"', 0),
            b'c' if self == Self::AnsiQuotes => {
                let key = following[1..].chars().next()?;
                (control(key), key.len_utf8())
            }
            b'0' if self == Self::Echo => {
                let (value, read) = number(0, digits, 8, 3);
                (byte(value), read)
            }
            b'0'..=b'7' if self != Self::Echo => {
                let (value, read) = number(u32::from(escaped - b'0'), digits, 8, 2);
                (byte(value), read)
            }
            b'x' => {
                let (value, read) = at_least_one_digit(number(0, digits, 16, 2))?;
                (byte(value), read)
            }
            // `printf` ne les lit pas dans son format.
            b'u' | b'U' if self == Self::PrintfFormat => return None,
            b'u' | b'U' => {
                let most = if *escaped == b'u' { 4 } else { 8 };
                let (value, read) = at_least_one_digit(number(0, digits, 16, most))?;
                (code_point(value), read)
            }
            _ => return None,
        };
        Some((special, 1 + read))
    }
}

/// Texte en cours de décodage.
#[derive(Debug, Default)]
struct Decoding {
    text: String,
    /// Suite de `text`, faite de petits morceaux : le module WebAssembly ajoute un octet deux fois plus vite qu'un
    /// caractère. Ils y sont entiers : c'est toujours de l'UTF-8.
    short: Vec<u8>,
    /// Le dernier texte ordinaire était long : le suivant l'est sans doute aussi.
    expects_long: bool,
    /// Rien n'a été ajouté depuis ce long texte.
    ends_with_long: bool,
}

impl Decoding {
    fn push(&mut self, character: char) {
        if character.is_ascii() {
            self.push_byte(character as u8);
        } else {
            let mut bytes = [0; 4];
            let encoded = character.encode_utf8(&mut bytes);
            self.short.extend_from_slice(encoded.as_bytes());
            self.ends_with_long = false;
        }
    }

    /// Toujours fondue dans la boucle : le navigateur, lui, ne l'y fond que si elle a servi avant qu'il recompile la boucle.
    #[inline(always)]
    fn push_byte(&mut self, byte: u8) {
        if self.ends_with_long {
            // Seul entre deux longs textes, il ne vaut pas un petit morceau.
            self.text.push(char::from(byte));
            self.ends_with_long = false;
        } else {
            self.short.push(byte);
        }
    }

    /// Recopie le texte ordinaire qui commence à `start`, et rend la position de sa fin. Ajoute à `tenths` le travail de le
    /// faire, en plus de le lire.
    fn copy_plain(&mut self, text: &str, start: usize, tenths: &mut u64) -> usize {
        let bytes = text.as_bytes();
        let written = self.short.len();
        let mut read = start;
        while !self.expects_long && read < start + SHORT {
            match bytes.get(read) {
                None | Some(b'\\') => {
                    *tenths += (read - start) as u64 * BYTE_TENTHS;
                    self.ends_with_long = false;
                    return read;
                }
                Some(byte) => self.short.push(*byte),
            }
            read += 1;
        }
        // Long : recopié d'un bloc.
        let end = read + byte_position(&bytes[read..], b'\\');
        self.short.truncate(written);
        self.join();
        self.text.push_str(&text[start..end]);
        self.expects_long = end - start >= SHORT;
        self.ends_with_long = self.expects_long;
        *tenths += LONG_TENTHS;
        end
    }

    /// Passe les petits morceaux dans `text`.
    fn join(&mut self) {
        if !self.short.is_empty() {
            self.text += str::from_utf8(&self.short).unwrap_or_default();
            self.short.clear();
        }
    }

    fn finish(mut self) -> String {
        if self.text.is_empty() {
            return String::from_utf8(self.short).unwrap_or_default();
        }
        self.join();
        self.text
    }
}

/// Caractère qu'une lettre annonce de la même façon dans toutes les écritures.
#[inline(always)]
fn letter(escaped: u8) -> Option<u8> {
    let special = LETTERS[usize::from(escaped)];
    (special != 0).then_some(special)
}

/// Pour chaque octet, le caractère de [`letter`], ou zéro.
const LETTERS: [u8; 256] = {
    let mut letters = [0; 256];
    letters[b'a' as usize] = 0x07;
    letters[b'b' as usize] = 0x08;
    letters[b'e' as usize] = 0x1b;
    letters[b'E' as usize] = 0x1b;
    letters[b'f' as usize] = 0x0c;
    letters[b'n' as usize] = b'\n';
    letters[b'r' as usize] = b'\r';
    letters[b't' as usize] = b'\t';
    letters[b'v' as usize] = 0x0b;
    letters[b'\\' as usize] = b'\\';
    letters
};

/// `\cX` : Ctrl-X.
fn control(key: char) -> char {
    byte(u32::from(key) & 0x1f)
}

/// Un octet devient le caractère Unicode de même numéro.
fn byte(value: u32) -> char {
    char::from(value.to_le_bytes()[0])
}

fn code_point(value: u32) -> char {
    char::from_u32(value).unwrap_or(char::REPLACEMENT_CHARACTER)
}

/// Ajoute à `value` au plus `most` chiffres (8 au plus), et rend aussi combien ont été lus.
fn number(mut value: u32, digits: &[u8], radix: u32, most: usize) -> (u32, usize) {
    let mut read = 0;
    while read < most
        && let Some(digit) = digits.get(read)
        && let Some(digit) = char::from(*digit).to_digit(radix)
    {
        value = value * radix + digit;
        read += 1;
    }
    (value, read)
}

fn at_least_one_digit(number: (u32, usize)) -> Option<(u32, usize)> {
    (number.1 > 0).then_some(number)
}
