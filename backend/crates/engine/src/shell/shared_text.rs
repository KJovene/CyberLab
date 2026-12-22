use std::fmt;
use std::ops::Deref;
use std::rc::Rc;

/// Valeur d'une variable : partagée entre les copies d'un shell, complétée sur place tant qu'elle ne l'est pas. Elle
/// connaît son nombre de caractères, pour ne pas reparcourir un texte d'un mégaoctet à chaque emploi.
#[derive(Clone, Default, PartialEq, Eq)]
pub(crate) struct SharedText(Rc<CountedText>);

#[derive(Clone, Default, PartialEq, Eq)]
struct CountedText {
    text: String,
    characters: u64,
}

impl SharedText {
    pub(crate) fn as_str(&self) -> &str {
        &self.0.text
    }

    /// Longueur en caractères.
    pub(crate) fn characters(&self) -> u64 {
        self.0.characters
    }

    /// Ajoute du texte à la fin ; le texte n'est recopié que si une autre copie du shell le voit encore.
    pub(crate) fn push_str(&mut self, text: &str) {
        let counted = Rc::make_mut(&mut self.0);
        counted.text.push_str(text);
        counted.characters += text.chars().count() as u64;
    }

    /// Le même texte, et non seulement un texte égal.
    pub(crate) fn is_same(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.0, &other.0)
    }
}

impl From<String> for SharedText {
    fn from(text: String) -> Self {
        let characters = text.chars().count() as u64;
        Self(Rc::new(CountedText { text, characters }))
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
    use super::SharedText;

    #[test]
    fn un_texte_seul_est_complete_sur_place_un_texte_partage_est_recopie() {
        let mut text = SharedText::from("été");
        let alone = text.clone();
        drop(alone);
        let before = text.clone();
        text.push_str("🔑");
        assert!(!text.is_same(&before), "partagé : recopié");
        assert_eq!(
            (before.as_str(), text.as_str(), text.characters()),
            ("été", "été🔑", 4)
        );
        let unique = text.clone();
        drop(text);
        let mut text = unique;
        let address = text.as_str().as_ptr();
        text.push_str("");
        assert_eq!(text.as_str().as_ptr(), address, "seul : complété sur place");
    }
}
