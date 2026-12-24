use std::cell::Cell;
use std::fmt;
use std::ops::Deref;
use std::rc::Rc;

const BLANK: u8 = 1;
const WILDCARD: u8 = 2;
/// Ce qu'est chaque octet : une longue valeur se parcourt plus vite avec une table qu'avec des comparaisons.
const MARKS: [u8; 256] = {
    let mut marks = [0; 256];
    marks[b' ' as usize] = BLANK;
    marks[b'\t' as usize] = BLANK;
    marks[b'\n' as usize] = BLANK;
    marks[b'*' as usize] = WILDCARD;
    marks[b'?' as usize] = WILDCARD;
    marks[b'[' as usize] = WILDCARD;
    marks
};

/// Joker d'un motif de chemin ou de texte.
pub(crate) fn is_wildcard(byte: u8) -> bool {
    MARKS[usize::from(byte)] == WILDCARD
}

/// Valeur d'une variable : partagée entre les copies d'un shell, complétée sur place tant qu'elle ne l'est pas. Elle
/// connaît son nombre de caractères, pour ne pas reparcourir un texte d'un mégaoctet à chaque emploi.
#[derive(Clone, Default, PartialEq, Eq)]
pub(crate) struct SharedText(Rc<CountedText>);

#[derive(Clone, Default)]
struct CountedText {
    text: String,
    characters: u64,
    /// Réponse de [`SharedText::marks`], une fois cherchée.
    marks: Cell<Option<Marks>>,
}

/// Ce qui compte dans une valeur employée hors guillemets.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Marks {
    /// Une espace, une tabulation ou un retour à la ligne.
    pub(crate) has_blank: bool,
    pub(crate) has_wildcard: bool,
}

impl PartialEq for CountedText {
    fn eq(&self, other: &Self) -> bool {
        self.text == other.text
    }
}

impl Eq for CountedText {}

impl SharedText {
    /// Texte dont le nombre de caractères est déjà connu.
    pub(crate) fn counted(text: String, characters: u64) -> Self {
        Self(Rc::new(CountedText {
            text,
            characters,
            marks: Cell::new(None),
        }))
    }

    /// Une partie de ce texte, de `characters` caractères. Elle n'a ni blanc ni joker si l'on sait qu'il n'en a pas.
    pub(crate) fn part(&self, part: &str, characters: u64) -> Self {
        let marks = self
            .0
            .marks
            .get()
            .filter(|marks| *marks == Marks::default());
        Self(Rc::new(CountedText {
            text: part.to_owned(),
            characters,
            marks: Cell::new(marks),
        }))
    }

    pub(crate) fn as_str(&self) -> &str {
        &self.0.text
    }

    /// Longueur en caractères.
    pub(crate) fn characters(&self) -> u64 {
        self.0.characters
    }

    /// Le texte n'est parcouru que la première fois.
    pub(crate) fn marks(&self) -> Marks {
        let known = self.0.marks.get();
        known.unwrap_or_else(|| {
            let mut seen = 0;
            for &byte in self.0.text.as_bytes() {
                seen |= MARKS[usize::from(byte)];
            }
            let marks = Marks {
                has_blank: seen & BLANK != 0,
                has_wildcard: seen & WILDCARD != 0,
            };
            self.0.marks.set(Some(marks));
            marks
        })
    }

    /// Oublie la réponse de [`SharedText::marks`], pour tous ceux qui partagent ce texte.
    pub(crate) fn forget_marks(&self) {
        self.0.marks.set(None);
    }

    /// Octets que [`SharedText::marks`] parcourrait.
    pub(crate) fn unread(&self) -> usize {
        if self.0.marks.get().is_some() {
            0
        } else {
            self.len()
        }
    }

    /// Ajoute du texte à la fin ; le texte n'est recopié que si une autre copie du shell le voit encore.
    pub(crate) fn push(&mut self, addition: &Self) {
        let counted = Rc::make_mut(&mut self.0);
        counted.text.push_str(addition);
        counted.characters += addition.characters();
        counted.marks.set(None);
    }

    /// Le même texte, et non seulement un texte égal.
    pub(crate) fn is_same(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.0, &other.0)
    }
}

impl From<String> for SharedText {
    fn from(text: String) -> Self {
        let characters = text.chars().count() as u64;
        Self::counted(text, characters)
    }
}

impl From<&str> for SharedText {
    fn from(text: &str) -> Self {
        Self::from(text.to_owned())
    }
}

impl Deref for SharedText {
    type Target = str;

    fn deref(&self) -> &str {
        self.as_str()
    }
}

impl fmt::Debug for SharedText {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(self.as_str(), formatter)
    }
}

#[cfg(test)]
mod tests {
    use super::{Marks, SharedText};

    #[test]
    fn un_texte_seul_est_complete_sur_place_un_texte_partage_est_recopie() {
        let mut text = SharedText::from("été");
        let alone = text.clone();
        drop(alone);
        let before = text.clone();
        text.push(&"🔑".into());
        assert!(!text.is_same(&before), "partagé : recopié");
        assert_eq!(
            (before.as_str(), text.as_str(), text.characters()),
            ("été", "été🔑", 4)
        );
        let unique = text.clone();
        drop(text);
        let mut text = unique;
        let address = text.as_str().as_ptr();
        text.push(&"".into());
        assert_eq!(text.as_str().as_ptr(), address, "seul : complété sur place");
    }

    #[test]
    fn une_partie_ne_garde_que_l_absence_de_blancs_et_de_jokers() {
        for (text, unread) in [("été-aa", 0), ("été *", "té".len())] {
            let text = SharedText::from(text);
            text.marks();
            let part = text.part(&text.as_str()["é".len().."été".len()], 2);
            assert_eq!((part.as_str(), part.characters()), ("té", 2));
            assert_eq!(part.unread(), unread);
        }
        let never_read = SharedText::from("ab").part("b", 1);
        assert_eq!(never_read.unread(), 1);
    }

    #[test]
    fn les_marques_d_un_texte_ne_sont_cherchees_qu_une_fois_et_suivent_ses_changements() {
        for (addition, has_blank, has_wildcard) in [
            ("a-b/é]!\\\u{a0}", false, false),
            (" ", true, false),
            ("\t", true, false),
            ("a\n", true, false),
            ("*", false, true),
            ("a?", false, true),
            ("[ ", true, true),
        ] {
            let mut text = SharedText::from("été");
            assert_eq!(text.unread(), "été".len());
            assert_eq!(text.marks(), Marks::default());
            assert_eq!(text.unread(), 0);
            text.push(&addition.into());
            let expected = Marks {
                has_blank,
                has_wildcard,
            };
            assert_eq!(text.marks(), expected, "{addition:?}");
        }
    }
}
