use crate::text::is_white_space;

/// Vrai si la ligne rappelle une commande de l'historique (`!!`, `!12`, `!cat`, `^a^b`). Comme dans bash, un
/// « ! » n'est qu'un caractère entre apostrophes, après une barre oblique inverse, en fin de ligne, devant un
/// blanc, `=`, `(` ou le guillemet qui ferme des guillemets doubles.
pub(super) fn recalls_history(line: &str) -> bool {
    if line.starts_with('^') {
        return true;
    }
    let characters: Vec<char> = line.chars().collect();
    let mut in_single = false;
    let mut in_double = false;
    let mut position = 0;
    while let Some(&character) = characters.get(position) {
        match character {
            '\\' if !in_single => position += 1,
            '\'' if !in_double => in_single = !in_single,
            '"' if !in_single => in_double = !in_double,
            '!' if !in_single && is_recall(&characters, position, in_double) => return true,
            _ => {}
        }
        position += 1;
    }
    false
}

/// Le « ! » placé à `position`, hors apostrophes, rappelle une commande.
fn is_recall(characters: &[char], position: usize, in_double: bool) -> bool {
    let (before, after) = characters.split_at(position);
    let after = &after[1..];
    let Some(&next) = after.first() else {
        return false;
    };
    if is_white_space(next) || next == '=' || next == '(' || (in_double && next == '"') {
        return false;
    }
    // `$!`, `[!a]` et `${!nom}` : une variable, un motif, une indirection.
    match before {
        [.., '$'] => false,
        [.., '['] => !after.contains(&']'),
        [.., '$', '{'] => !after.contains(&'}'),
        _ => true,
    }
}
