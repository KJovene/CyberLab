//! Accolades : `a{b,c}d` donne `abd acd`, `{1..3}` donne `1 2 3`. Un mot en devient plusieurs.

use super::piece::Piece;
use super::scope::ExpansionScope;
use crate::limits::LimitExceeded;
use crate::shell::stop::Stop;
use crate::text::is_number;

/// Mots produits par un seul mot.
const MAX_WORDS: usize = 1000;
/// Groupes `{…,…}` les uns dans les autres.
const MAX_DEPTH: u64 = 64;
/// Groupes en cours sur un même mot, côte à côte ou imbriqués.
const MAX_GROUPS: usize = 256;
/// Au-delà, JavaScript ne compte plus juste : le texte n'est pas une suite.
const MAX_BOUND: u64 = (1 << 53) - 1;

const WORD_LIMIT: LimitExceeded = LimitExceeded::new(
    "nombre de mots produits par les accolades",
    MAX_WORDS as u64,
);
const DEPTH_LIMIT: LimitExceeded =
    LimitExceeded::new("niveau d'imbrication des accolades", MAX_DEPTH);
const GROUP_LIMIT: LimitExceeded =
    LimitExceeded::new("nombre de groupes d'accolades d'un mot", MAX_GROUPS as u64);

/// Un caractère tapé hors guillemets, ou un morceau qui reste entier, désigné par sa position dans le mot.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Item {
    Character(char),
    Whole(usize),
}

/// Mots donnés par un mot, de gauche à droite ; le mot lui-même s'il n'a rien à développer.
pub(super) fn expand(
    pieces: Vec<Piece>,
    scope: &mut dyn ExpansionScope,
) -> Result<Vec<Vec<Piece>>, Stop> {
    let has_brace = |piece: &Piece| matches!(piece, Piece::Literal(text) if text.contains('{'));
    if !pieces.iter().any(has_brace) {
        return Ok(vec![pieces]);
    }
    let words = expand_items(items_of(&pieces), scope)?;
    let words = words.iter().map(|word| pieces_of(word, &pieces));
    Ok(words.collect())
}

/// Groupe en cours : chacune de ses possibilités donne un mot, à développer à son tour.
struct OpenGroup {
    before: Vec<Item>,
    alternatives: std::vec::IntoIter<Vec<Item>>,
    after: Vec<Item>,
}

impl OpenGroup {
    fn next_word(&mut self) -> Option<Vec<Item>> {
        let alternative = self.alternatives.next()?;
        Some([self.before.as_slice(), &alternative, &self.after].concat())
    }
}

/// Une pile de groupes, et non une récursion : le joueur choisit leur nombre.
fn expand_items(word: Vec<Item>, scope: &mut dyn ExpansionScope) -> Result<Vec<Vec<Item>>, Stop> {
    let mut words = Vec::new();
    let mut groups: Vec<OpenGroup> = Vec::new();
    let mut next = Some(word);
    loop {
        let Some(word) = next.take() else {
            let Some(group) = groups.last_mut() else {
                return Ok(words);
            };
            next = group.next_word();
            if next.is_none() {
                groups.pop();
            }
            continue;
        };
        scope.production().add(word.len() as u64)?;
        if words.len() % 64 == 0 {
            scope.check_budget()?;
        }
        match Group::first_in(&word)? {
            Some(group) if groups.len() < MAX_GROUPS => groups.push(OpenGroup {
                before: word[..group.start].to_vec(),
                alternatives: group.alternatives.into_iter(),
                after: word[group.end + 1..].to_vec(),
            }),
            Some(_) => return Err(GROUP_LIMIT.into()),
            None if words.len() < MAX_WORDS => words.push(word),
            None => return Err(WORD_LIMIT.into()),
        }
    }
}

/// Groupe à développer : la position de ses accolades, et ce qui peut le remplacer.
struct Group {
    start: usize,
    end: usize,
    alternatives: Vec<Vec<Item>>,
}

/// Accolade ouvrante.
struct Brace {
    start: usize,
    /// Accolade fermante, s'il y en a une.
    end: Option<usize>,
    /// Virgules qui séparent ses possibilités.
    commas: Vec<usize>,
    /// Accolade qui la contient, par sa place dans la liste.
    parent: Option<usize>,
}

impl Group {
    /// Premier groupe d'un mot : `{a,b}` ou une suite `{1..3}`. Une accolade jamais fermée n'est qu'un caractère.
    fn first_in(word: &[Item]) -> Result<Option<Self>, LimitExceeded> {
        let braces = Brace::all_in(word);
        check_depth(&braces)?;
        for brace in braces {
            let Some(end) = brace.end else {
                continue;
            };
            let alternatives = if brace.commas.is_empty() {
                sequence(&word[brace.start + 1..end])?
            } else {
                Some(brace.alternatives(word, end))
            };
            if let Some(alternatives) = alternatives {
                if alternatives.len() > MAX_WORDS {
                    return Err(WORD_LIMIT);
                }
                return Ok(Some(Self {
                    start: brace.start,
                    end,
                    alternatives,
                }));
            }
        }
        Ok(None)
    }
}

impl Brace {
    /// Accolades ouvrantes d'un mot, dans l'ordre.
    fn all_in(word: &[Item]) -> Vec<Self> {
        let mut braces: Vec<Self> = Vec::new();
        // Celles qui ne sont pas fermées, la plus récente en dernier.
        let mut open: Vec<usize> = Vec::new();
        for (position, item) in word.iter().enumerate() {
            let innermost = open.last().copied();
            match (item, innermost) {
                (Item::Character('{'), parent) => {
                    open.push(braces.len());
                    braces.push(Self {
                        start: position,
                        end: None,
                        commas: Vec::new(),
                        parent,
                    });
                }
                (Item::Character(','), Some(brace)) => braces[brace].commas.push(position),
                (Item::Character('}'), Some(brace)) => {
                    braces[brace].end = Some(position);
                    open.pop();
                }
                _ => {}
            }
        }
        braces
    }

    fn alternatives(&self, word: &[Item], end: usize) -> Vec<Vec<Item>> {
        let mut start = self.start + 1;
        let ends = self.commas.iter().copied().chain([end]);
        ends.map(|end| {
            let alternative = word[start..end].to_vec();
            start = end + 1;
            alternative
        })
        .collect()
    }
}

fn check_depth(braces: &[Brace]) -> Result<(), LimitExceeded> {
    let mut depths: Vec<u64> = Vec::with_capacity(braces.len());
    for brace in braces {
        // L'accolade englobante est avant elle dans la liste.
        let outer = brace.parent.map_or(0, |parent| depths[parent]);
        let is_list = brace.end.is_some() && !brace.commas.is_empty();
        let depth = outer + u64::from(is_list);
        if depth > MAX_DEPTH {
            return Err(DEPTH_LIMIT);
        }
        depths.push(depth);
    }
    Ok(())
}

/// Mots d'une suite : `1..5`, `a..e`, `01..10..2` ; `None` si le texte n'en est pas une.
fn sequence(items: &[Item]) -> Result<Option<Vec<Vec<Item>>>, LimitExceeded> {
    let characters = items.iter().map(|item| match item {
        Item::Character(character) => Some(*character),
        Item::Whole(_) => None,
    });
    let Some(text) = characters.collect::<Option<String>>() else {
        return Ok(None);
    };
    let parts: Vec<&str> = text.split("..").collect();
    let (first, last, step) = match parts[..] {
        [first, last] => (first, last, "1"),
        [first, last, step] if is_integer(step) => (first, last, step),
        _ => return Ok(None),
    };
    // Une suite de pas nul avance de 1 en 1.
    let step = step.trim_start_matches('-').parse().unwrap_or(i64::MAX);
    let step = step.max(1);
    let words = if let (Some(first), Some(last)) = (letter(first), letter(last)) {
        let letters = progression(first, last, step)?;
        let letters = letters.filter_map(|code| u8::try_from(code).ok());
        letters
            .map(|code| vec![Item::Character(char::from(code))])
            .collect()
    } else if let (Some(low), Some(high)) = (bound(first), bound(last)) {
        // `{01..10}` : autant de chiffres partout.
        let width = if has_leading_zero(first) || has_leading_zero(last) {
            first.len().max(last.len())
        } else {
            0
        };
        let numbers = progression(low, high, step)?;
        numbers
            .map(|number| {
                let sign = if number < 0 { "-" } else { "" };
                let digits = width.saturating_sub(sign.len());
                let text = format!("{sign}{:0>digits$}", number.unsigned_abs());
                text.chars().map(Item::Character).collect()
            })
            .collect()
    } else {
        return Ok(None);
    };
    Ok(Some(words))
}

/// Nombres de `first` à `last`, dans un sens ou dans l'autre.
fn progression(
    first: i64,
    last: i64,
    step: i64,
) -> Result<impl Iterator<Item = i64>, LimitExceeded> {
    let steps = (last - first).abs() / step;
    if steps >= MAX_WORDS as i64 {
        return Err(WORD_LIMIT);
    }
    let direction = if first <= last { 1 } else { -1 };
    Ok((0..=steps).map(move |index| first + direction * index * step))
}

fn letter(text: &str) -> Option<i64> {
    match text.as_bytes() {
        [letter] if letter.is_ascii_alphabetic() => Some(i64::from(*letter)),
        _ => None,
    }
}

fn bound(text: &str) -> Option<i64> {
    let number: i64 = is_integer(text).then(|| text.parse().ok()).flatten()?;
    (number.unsigned_abs() <= MAX_BOUND).then_some(number)
}

fn is_integer(text: &str) -> bool {
    is_number(text.strip_prefix('-').unwrap_or(text))
}

fn has_leading_zero(text: &str) -> bool {
    let digits = text.strip_prefix('-').unwrap_or(text);
    digits.len() > 1 && digits.starts_with('0')
}

fn items_of(pieces: &[Piece]) -> Vec<Item> {
    let mut items = Vec::new();
    for (index, piece) in pieces.iter().enumerate() {
        match piece {
            Piece::Literal(text) => items.extend(text.chars().map(Item::Character)),
            _ => items.push(Item::Whole(index)),
        }
    }
    items
}

/// Morceaux d'un mot obtenu ; `original` : ceux du mot de départ.
fn pieces_of(word: &[Item], original: &[Piece]) -> Vec<Piece> {
    let mut pieces: Vec<Piece> = Vec::new();
    for item in word {
        match item {
            Item::Whole(index) => pieces.push(original[*index].clone()),
            Item::Character(character) => match pieces.last_mut() {
                Some(Piece::Literal(text)) => text.push(*character),
                _ => pieces.push(Piece::Literal((*character).into())),
            },
        }
    }
    pieces
}
