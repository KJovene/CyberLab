use std::collections::BTreeMap;

use crate::limits::cost;
use crate::text::common_length;
use crate::world::HttpRequest;

const FORM_TYPE: &str = "application/x-www-form-urlencoded";

/// Travail de ranger un champ, puis un champ sans nom ; de passer un séparateur ; de décoder un nom ou une valeur.
const FIELD_COST: u64 = 11;
const UNNAMED_COST: u64 = 7;
const SEPARATOR_COST: u64 = 1;
const DECODED_COST: u64 = 2;

/// Champs du corps d'une requête, s'il est annoncé comme un formulaire. Ajoute à `work` le travail de les lire.
pub(super) fn submitted_form(request: &HttpRequest, work: &mut u64) -> BTreeMap<String, String> {
    let content_type = request.headers().get("Content-Type").unwrap_or_default();
    if content_type.to_ascii_lowercase().starts_with(FORM_TYPE) {
        parse_form(request.body(), work)
    } else {
        BTreeMap::new()
    }
}

/// Champs d'un texte `a=1&b=x%20y` (paramètres d'une adresse ou formulaire). Le dernier champ d'un même nom
/// l'emporte. Ajoute à `work` le travail de les lire, en caractères.
pub(super) fn parse_form(text: &str, work: &mut u64) -> BTreeMap<String, String> {
    let mut fields = Vec::new();
    for field in text.split('&') {
        *work += SEPARATOR_COST;
        if field.is_empty() {
            continue;
        }
        let (name, value) = field.split_once('=').unwrap_or((field, ""));
        *work += if name.is_empty() {
            UNNAMED_COST
        } else {
            FIELD_COST
        };
        fields.push((decode(name, work), decode(value, work)));
    }
    *work += 3 * cost::scanned(text.len());
    // Des noms au même début sont relus à chaque comparaison du tri.
    fields.sort_by(|(left, _), (right, _)| left.cmp(right));
    let neighbors = fields.windows(2);
    let common = neighbors.map(|pair| common_length(&pair[0].0, &pair[1].0));
    let comparisons = u64::from(fields.len().checked_ilog2().unwrap_or(0)) + 2;
    *work += cost::scanned(common.sum()) * comparisons;
    fields.into_iter().collect()
}

/// Décode `+` et `%XX`. Un texte qui contient une séquence `%` invalide ne garde que ses `+` décodés.
fn decode(text: &str, work: &mut u64) -> String {
    let spaced = if text.contains('+') {
        *work += cost::count(text, b'+') / 4;
        text.replace('+', " ")
    } else {
        text.to_owned()
    };
    if spaced.contains('%') {
        *work += DECODED_COST;
        percent_decode(&spaced, work).unwrap_or(spaced)
    } else {
        spaced
    }
}

fn percent_decode(text: &str, work: &mut u64) -> Option<String> {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let Some((&byte, after)) = rest.split_first() {
        if byte == b'%' {
            let digits = after.split_at_checked(2);
            let decoded = digits.and_then(|(digits, after)| {
                let byte = hex_digit(digits[0])? * 16 + hex_digit(digits[1])?;
                Some((byte, after))
            });
            let Some((byte, after)) = decoded else {
                *work += cost::examined(text.len() - rest.len()) / 4;
                return None;
            };
            bytes.push(byte);
            rest = after;
        } else {
            bytes.push(byte);
            rest = after;
        }
    }
    *work += cost::examined(text.len()) / 4;
    String::from_utf8(bytes).ok()
}

fn hex_digit(byte: u8) -> Option<u8> {
    let digit = char::from(byte).to_digit(16)?;
    u8::try_from(digit).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_champ_n_est_decode_que_si_toutes_ses_sequences_sont_valides() {
        for (written, expected) in [
            ("a", "a"),
            ("a+b", "a b"),
            ("%C3%A9+%41é", "é Aé"),
            ("%4", "%4"),
            ("%", "%"),
            ("%41%zz+", "%41%zz "),
            ("%é1", "%é1"),
            ("%ff", "%ff"),
            ("%2B%25", "+%"),
        ] {
            assert_eq!(decode(written, &mut 0), expected, "{written}");
        }
    }

    #[test]
    fn le_dernier_champ_d_un_meme_nom_l_emporte() {
        let fields = parse_form("&a=1&&b&a=x%20y=z&", &mut 0);
        let fields: Vec<_> = fields
            .iter()
            .map(|(n, v)| (n.as_str(), v.as_str()))
            .collect();
        assert_eq!(fields, [("a", "x y=z"), ("b", "")]);
    }
}
