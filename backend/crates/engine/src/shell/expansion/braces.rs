//! Accolades : `a{b,c}d` donne `abd acd`, `{1..3}` donne `1 2 3`. Un mot en devient plusieurs.

mod sequence;

use std::ops::Range;

use super::piece::Piece;
use super::scope::ExpansionScope;
use crate::limits::{LimitExceeded, cost};
use crate::shell::stop::Stop;

/// Mots produits par un seul mot.
const MAX_WORDS: usize = 1000;
/// Groupes `{…,…}` les uns dans les autres.
const MAX_DEPTH: u64 = 64;
/// Groupes en cours sur un même mot, côte à côte ou imbriqués.
const MAX_GROUPS: usize = 256;

/// Travail de former un mot, en chemin ou à la fin : voir [`ExpansionScope::charge`].
const WORD_COST: u64 = 16;
/// Travail de lire les bornes d'une suite et d'écrire ses nombres, en plus de ses mots.
const SEQUENCE_COST: u64 = 24;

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

impl Item {
    /// Travail de le rendre à un mot obtenu : un morceau entier y est recopié, puis développé à part.
    fn cost(self) -> u64 {
        match self {
            Self::Character(_) => 1,
            Self::Whole(_) => 7,
        }
    }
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
    let items: u64 = words.iter().flatten().map(|item| item.cost()).sum();
    scope.charge(words.len() as u64 * WORD_COST + items)?;
    let words = words.iter().map(|word| pieces_of(word, &pieces));
    Ok(words.collect())
}

/// Mot obtenu en chemin.
struct Word {
    items: Vec<Item>,
    /// Avant cette position, aucune accolade ne donnera de groupe.
    start: usize,
}

/// Groupe en cours : chacune de ses possibilités donne un mot, à développer à son tour.
struct OpenGroup {
    word: Vec<Item>,
    group: Group,
}

impl OpenGroup {
    fn next_word(&mut self) -> Option<Word> {
        let Group {
            start,
            end,
            next_start,
            alternatives,
        } = &mut self.group;
        let (before, after) = (&self.word[..*start], &self.word[*end + 1..]);
        let items = match alternatives {
            Alternatives::Parts(parts) => [before, &self.word[parts.next()?], after].concat(),
            Alternatives::Sequence(words) => [before, &words.next()?, after].concat(),
        };
        Some(Word {
            items,
            start: *next_start,
        })
    }
}

/// Une pile de groupes, et non une récursion : le joueur choisit leur nombre.
fn expand_items(word: Vec<Item>, scope: &mut dyn ExpansionScope) -> Result<Vec<Vec<Item>>, Stop> {
    let mut words = Vec::new();
    let mut groups: Vec<OpenGroup> = Vec::new();
    let mut braces = Vec::new();
    let mut next = Some(Word {
        items: word,
        start: 0,
    });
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
        let Word { items, start } = word;
        scope.production().add(items.len() as u64)?;
        if words.len() % 64 == 0 {
            scope.check_budget()?;
        }
        if groups.is_empty() {
            check_depth(&items)?;
        }
        let (group, read) = Group::first_in(&items, start, &mut braces)?;
        scope.charge(WORD_COST + cost::copied(size_of_val(&*items)) + cost::examined(read))?;
        match group {
            Some(group) if groups.len() < MAX_GROUPS => {
                if matches!(group.alternatives, Alternatives::Sequence(_)) {
                    scope.charge(SEQUENCE_COST)?;
                }
                groups.push(OpenGroup { word: items, group });
            }
            Some(_) => return Err(GROUP_LIMIT.into()),
            None if words.len() < MAX_WORDS => words.push(items),
            None => return Err(WORD_LIMIT.into()),
        }
    }
}

/// Groupe à développer : la position de ses accolades, et ce qui peut le remplacer.
struct Group {
    start: usize,
    end: usize,
    /// Où chercher le groupe suivant, une fois celui-ci remplacé.
    next_start: usize,
    alternatives: Alternatives,
}

enum Alternatives {
    /// Entre les virgules : des parties du mot.
    Parts(std::vec::IntoIter<Range<usize>>),
    Sequence(std::vec::IntoIter<Vec<Item>>),
}

/// Accolade ouvrante.
#[derive(Clone, Copy)]
struct Brace {
    start: usize,
    /// Accolade fermante, s'il y en a une.
    end: Option<usize>,
    /// Des virgules séparent ses possibilités.
    has_commas: bool,
    /// Accolade qui la contient, par sa place dans la liste.
    parent: Option<usize>,
}

impl Group {
    /// Premier groupe d'un mot à partir de `start` : `{a,b}` ou une suite `{1..3}`. Une accolade jamais fermée n'est qu'un
    /// caractère. Le nombre rendu est celui des éléments lus : la lecture s'arrête à la fin du groupe. `braces` ne sert
    /// qu'ici ; elle est gardée d'un mot à l'autre pour sa place.
    fn first_in(
        word: &[Item],
        start: usize,
        braces: &mut Vec<Brace>,
    ) -> Result<(Option<Self>, usize), LimitExceeded> {
        braces.clear();
        let mut innermost = None;
        for (position, item) in word.iter().enumerate().skip(start) {
            innermost = Brace::read(position, *item, innermost, braces);
            // Tout ce qui est ouvert est refermé : aucune accolade d'avant ne peut plus changer.
            if innermost.is_none() && !braces.is_empty() {
                let group = Self::first_of(braces, word)?;
                if group.is_some() {
                    return Ok((group, position + 1 - start));
                }
                braces.clear();
            }
        }
        Ok((Self::first_of(braces, word)?, word.len() - start))
    }

    fn first_of(braces: &[Brace], word: &[Item]) -> Result<Option<Self>, LimitExceeded> {
        for brace in braces {
            let Some(end) = brace.end else {
                continue;
            };
            let alternatives = if brace.has_commas {
                let parts = parts_of(word, brace.start + 1..end);
                if parts.len() > MAX_WORDS {
                    return Err(WORD_LIMIT);
                }
                Alternatives::Parts(parts.into_iter())
            } else if let Some(words) = sequence_of(&word[brace.start + 1..end])? {
                Alternatives::Sequence(words.into_iter())
            } else {
                continue;
            };
            return Ok(Some(Self {
                start: brace.start,
                end,
                next_start: brace.outermost_closed(braces).start,
                alternatives,
            }));
        }
        Ok(None)
    }
}

impl Brace {
    /// Lit un élément de plus : ajoute à `braces` l'accolade qu'il ouvre, ou complète celle qu'il ferme. `innermost` est la
    /// dernière qui reste ouverte, par sa place dans la liste ; la nouvelle est rendue.
    fn read(
        position: usize,
        item: Item,
        innermost: Option<usize>,
        braces: &mut Vec<Self>,
    ) -> Option<usize> {
        match (item, innermost) {
            (Item::Character('{'), parent) => {
                braces.push(Self {
                    start: position,
                    end: None,
                    has_commas: false,
                    parent,
                });
                Some(braces.len() - 1)
            }
            (Item::Character(','), Some(brace)) => {
                braces[brace].has_commas = true;
                innermost
            }
            (Item::Character('}'), Some(brace)) => {
                braces[brace].end = Some(position);
                braces[brace].parent
            }
            _ => innermost,
        }
    }

    /// La plus grande accolade fermée qui contient celle-ci, ou elle-même. Une fois ce groupe remplacé, elle peut devenir une
    /// suite : `{1..{2,3}}` donne `{1..2}`.
    fn outermost_closed(self, braces: &[Self]) -> Self {
        let mut outermost = self;
        while let Some(parent) = outermost.parent.map(|parent| braces[parent])
            && parent.end.is_some()
        {
            outermost = parent;
        }
        outermost
    }
}

/// Parties de `content` entre ses virgules, celles des accolades intérieures exceptées.
fn parts_of(word: &[Item], content: Range<usize>) -> Vec<Range<usize>> {
    let mut parts = Vec::new();
    let mut start = content.start;
    let mut depth = 0;
    for position in content.clone() {
        match word[position] {
            Item::Character('{') => depth += 1,
            Item::Character('}') => depth -= 1,
            Item::Character(',') if depth == 0 => {
                parts.push(start..position);
                start = position + 1;
            }
            _ => {}
        }
    }
    parts.push(start..content.end);
    parts
}

/// Vérifie l'imbrication des groupes d'un mot, avant d'en développer aucun : elle ne fait ensuite que diminuer.
fn check_depth(word: &[Item]) -> Result<(), LimitExceeded> {
    let mut braces = Vec::new();
    let mut innermost = None;
    for (position, item) in word.iter().enumerate() {
        innermost = Brace::read(position, *item, innermost, &mut braces);
    }
    let mut depths: Vec<u64> = Vec::with_capacity(braces.len());
    for brace in &braces {
        // L'accolade englobante est avant elle dans la liste.
        let outer = brace.parent.map_or(0, |parent| depths[parent]);
        let is_list = brace.end.is_some() && brace.has_commas;
        let depth = outer + u64::from(is_list);
        if depth > MAX_DEPTH {
            return Err(DEPTH_LIMIT);
        }
        depths.push(depth);
    }
    Ok(())
}

/// Mots de la suite que `items` écrit, s'il en écrit une.
fn sequence_of(items: &[Item]) -> Result<Option<Vec<Vec<Item>>>, LimitExceeded> {
    // Presque toutes les accolades sans virgule s'arrêtent ici.
    if !items.contains(&Item::Character('.')) {
        return Ok(None);
    }
    let characters = items.iter().map(|item| match item {
        Item::Character(character) => Some(*character),
        Item::Whole(_) => None,
    });
    let Some(text) = characters.collect::<Option<String>>() else {
        return Ok(None);
    };
    let words = sequence::words_of(&text)?;
    let items = |word: String| word.chars().map(Item::Character).collect();
    Ok(words.map(|words| words.into_iter().map(items).collect()))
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
