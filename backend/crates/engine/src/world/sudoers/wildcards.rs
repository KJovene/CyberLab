/// Compare un texte à un motif où `*` vaut n'importe quelle suite de caractères ; `?`, `[…]` et `\` y sont de simples
/// caractères, comme dans le moteur TypeScript. Le temps est la somme des deux longueurs : chaque morceau du motif est
/// cherché une fois, au plus tôt, après le précédent.
pub(super) fn matches(pattern: &str, text: &str) -> bool {
    let Some((prefix, rest)) = pattern.split_once('*') else {
        return pattern == text;
    };
    let (middle, suffix) = rest.rsplit_once('*').unwrap_or(("", rest));
    let text = text.strip_prefix(prefix);
    let Some(mut text) = text.and_then(|text| text.strip_suffix(suffix)) else {
        return false;
    };
    middle.split('*').all(|part| {
        let found = text.split_once(part);
        text = found.map_or("", |(_, after)| after);
        found.is_some()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Définition même du motif, sans souci de temps.
    fn matches_slowly(pattern: &[char], text: &[char]) -> bool {
        match pattern {
            [] => text.is_empty(),
            ['*', rest @ ..] => (0..=text.len()).any(|k| matches_slowly(rest, &text[k..])),
            [first, rest @ ..] => text.first() == Some(first) && matches_slowly(rest, &text[1..]),
        }
    }

    /// Toutes les suites d'au plus `length` caractères de `alphabet`.
    fn words(alphabet: &[char], length: u32) -> Vec<Vec<char>> {
        let mut words = vec![Vec::new()];
        let mut last = words.clone();
        for _ in 0..length {
            let longer = last.iter().flat_map(|word| {
                let extend = |letter: &char| [word.as_slice(), &[*letter]].concat();
                alphabet.iter().map(extend).collect::<Vec<_>>()
            });
            last = longer.collect();
            words.extend_from_slice(&last);
        }
        words
    }

    #[test]
    fn tous_les_petits_motifs_ont_le_resultat_de_leur_definition() {
        let texts = words(&['a', 'é'], 5);
        for pattern in words(&['a', 'é', '*'], 5) {
            let written: String = pattern.iter().collect();
            for text in &texts {
                let expected = matches_slowly(&pattern, text);
                let text: String = text.iter().collect();
                assert_eq!(matches(&written, &text), expected, "{written} / {text}");
            }
        }
    }
}
