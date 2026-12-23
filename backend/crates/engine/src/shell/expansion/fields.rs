//! Découpage en mots de ce que les développements produisent.

use std::collections::BTreeSet;
use std::rc::Rc;

use super::pattern_text::{Nature, PatternText};
use super::scope::Production;
use crate::limits::{LimitExceeded, cost};
use crate::shell::SharedText;

/// Mots d'une commande, son nom compris.
pub(super) const MAX_WORDS: usize = 4096;
pub(super) const WORD_LIMIT: LimitExceeded =
    LimitExceeded::new("nombre de mots d'une commande", MAX_WORDS as u64);

/// Séparateurs quand `IFS` n'est pas définie.
const DEFAULT_SEPARATORS: &str = " \t\n";

/// Caractères d'`IFS` : ceux qui séparent les mots.
#[derive(Debug)]
pub(crate) struct Separators {
    /// Valeur d'`IFS`, si elle est définie.
    written: Option<SharedText>,
    /// Pour chaque octet, s'il est un séparateur ASCII : une valeur est parcourue octet par octet.
    ascii: [bool; 256],
    /// Les mêmes, réduits à l'espace, à la tabulation et au retour à la ligne.
    blanks: [bool; 256],
    others: BTreeSet<char>,
    /// Rien d'autre que l'espace, la tabulation et le retour à la ligne.
    are_blanks: bool,
}

impl Separators {
    pub(super) fn new(written: Option<&SharedText>) -> Self {
        let mut ascii = [false; 256];
        let mut others = BTreeSet::new();
        let mut are_blanks = true;
        for character in written.map_or(DEFAULT_SEPARATORS, |text| text).chars() {
            are_blanks &= DEFAULT_SEPARATORS.contains(character);
            match u8::try_from(character) {
                Ok(byte) if byte.is_ascii() => ascii[usize::from(byte)] = true,
                _ => {
                    others.insert(character);
                }
            }
        }
        let mut blanks = [false; 256];
        for blank in DEFAULT_SEPARATORS.bytes().map(usize::from) {
            blanks[blank] = ascii[blank];
        }
        Self {
            written: written.cloned(),
            ascii,
            blanks,
            others,
            are_blanks,
        }
    }

    /// Lus dans cette même valeur d'`IFS`.
    pub(super) fn are_from(&self, written: Option<&SharedText>) -> bool {
        match (&self.written, written) {
            (Some(known), Some(written)) => known.is_same(written),
            (None, None) => true,
            _ => false,
        }
    }

    fn are_empty(&self) -> bool {
        self.written.as_ref().is_some_and(|text| text.is_empty())
    }

    fn contains(&self, character: char) -> bool {
        match u8::try_from(character) {
            Ok(byte) if byte.is_ascii() => self.ascii[usize::from(byte)],
            _ => self.others.contains(&character),
        }
    }

    /// `text` sans les blancs séparateurs qui le commencent.
    fn skip_blanks<'t>(&self, text: &'t str) -> &'t str {
        let start = text
            .bytes()
            .position(|byte| !self.blanks[usize::from(byte)]);
        &text[start.unwrap_or(text.len())..]
    }

    /// Position du premier séparateur de `text`.
    fn first_in(&self, text: &str) -> Option<usize> {
        if self.others.is_empty() {
            return text.bytes().position(|byte| self.ascii[usize::from(byte)]);
        }
        text.find(|character| self.contains(character))
    }

    /// Travail de les chercher dans `text`.
    fn cost_of_search(&self, text: &str) -> u64 {
        if self.others.is_empty() {
            cost::searched(text.len())
        } else {
            text.len() as u64
        }
    }
}

/// Mot en cours de développement ; ses parties protégées ne sont pas des motifs.
#[derive(Debug, Default)]
pub(super) struct Field {
    pub(super) text: PatternText,
    /// Il contient des guillemets : même vide, c'est un mot.
    is_quoted: bool,
}

impl Field {
    fn is_started(&self) -> bool {
        self.is_quoted || !self.text.is_empty()
    }
}

/// Mots formés par les morceaux d'un même mot de la ligne.
#[derive(Debug)]
pub(super) struct Fields {
    /// Absents quand rien ne doit être découpé : affectation, motif, calcul.
    separators: Option<Rc<Separators>>,
    /// Les jokers y comptent : c'est un mot ou un motif.
    has_wildcards: bool,
    done: Vec<Field>,
    current: Field,
    /// Un blanc vient de finir le mot en cours ; le suivant ne commence que s'il y a du texte.
    is_ending: bool,
    /// Caractères de tous ces mots.
    characters: u64,
    /// Valeur qui forme tout le texte tant que rien d'autre ne s'y ajoute, et sa nature : elle n'est pas recopiée.
    whole: Option<(SharedText, Nature)>,
}

impl Fields {
    pub(super) fn split_on(separators: Rc<Separators>) -> Self {
        Self {
            separators: Some(separators),
            ..Self::pattern()
        }
    }

    /// Un seul motif, quoi qu'il contienne.
    pub(super) fn pattern() -> Self {
        Self {
            has_wildcards: true,
            ..Self::text()
        }
    }

    /// Un seul texte, dont aucun caractère ne compte : affectation, calcul.
    pub(super) fn text() -> Self {
        Self {
            separators: None,
            has_wildcards: false,
            done: Vec::new(),
            current: Field::default(),
            is_ending: false,
            characters: 0,
            whole: None,
        }
    }

    /// Travail de chercher où découper `value`.
    pub(super) fn cost_of_split(&self, value: &str) -> u64 {
        let separators = self.separators.as_ref();
        separators.map_or(0, |separators| separators.cost_of_search(value))
    }

    /// Vrai si les blancs et les jokers d'une valeur ne changent rien : inutile de les chercher.
    pub(super) fn ignores_marks(&self) -> bool {
        self.separators.is_none() && !self.has_wildcards
    }

    /// Vrai si une valeur reste d'un seul tenant. `has_blank` : elle contient une espace, une tabulation ou un retour à la
    /// ligne.
    pub(super) fn keeps_whole(&self, has_blank: bool) -> bool {
        let separators = self.separators.as_ref();
        separators.is_none_or(|separators| separators.are_blanks && !has_blank)
    }

    /// Octets à recopier pour ajouter `value` d'un seul tenant : aucun si elle peut former tout le texte à elle seule.
    pub(super) fn copied_by(&self, value: &str) -> usize {
        if self.can_be_whole() {
            0
        } else {
            value.len() + self.uncopied()
        }
    }

    /// Octets de la valeur qui forme tout le texte : ajouter autre chose oblige à la recopier.
    pub(super) fn uncopied(&self) -> usize {
        self.whole.as_ref().map_or(0, |(value, _)| value.len())
    }

    fn can_be_whole(&self) -> bool {
        self.separators.is_none() && self.whole.is_none() && self.current.text.is_empty()
    }

    /// Ajoute une valeur d'un seul tenant.
    pub(super) fn add_whole(
        &mut self,
        value: &SharedText,
        nature: Nature,
        production: &mut Production,
    ) -> Result<(), LimitExceeded> {
        if !self.can_be_whole() || value.is_empty() {
            return self.add_counted(value, value.characters(), nature, production);
        }
        production.add(value.characters())?;
        self.characters += value.characters();
        self.whole = Some((value.clone(), nature));
        Ok(())
    }

    /// Recopie la valeur qui formait tout le texte : autre chose s'y ajoute.
    fn copy_whole(&mut self) {
        if let Some((value, nature)) = self.whole.take() {
            self.current.text.push(&value, nature);
        }
    }

    /// Ajoute du texte d'un seul tenant.
    pub(super) fn add(
        &mut self,
        text: &str,
        nature: Nature,
        production: &mut Production,
    ) -> Result<(), LimitExceeded> {
        self.add_counted(text, text.chars().count() as u64, nature, production)
    }

    /// Ajoute du texte dont la longueur en caractères est déjà connue.
    fn add_counted(
        &mut self,
        text: &str,
        characters: u64,
        nature: Nature,
        production: &mut Production,
    ) -> Result<(), LimitExceeded> {
        self.settle()?;
        self.current.is_quoted |= nature == Nature::Protected;
        if text.is_empty() {
            return Ok(());
        }
        production.add(characters)?;
        self.characters += characters;
        self.copy_whole();
        self.current.text.push(text, nature);
        Ok(())
    }

    /// Ajoute une valeur développée hors guillemets : découpée selon `IFS`, et encore soumise aux motifs si elle est
    /// `Open`.
    pub(super) fn add_split(
        &mut self,
        value: &str,
        nature: Nature,
        production: &mut Production,
    ) -> Result<(), LimitExceeded> {
        let separators = match &self.separators {
            Some(separators) if !separators.are_empty() => Rc::clone(separators),
            _ => return self.add(value, nature, production),
        };
        let mut rest = value;
        while let Some(first) = rest.chars().next() {
            if separators.contains(first) {
                // Plusieurs blancs de suite ne séparent qu'une fois ; tout autre séparateur finit un mot, même vide.
                if matches!(first, ' ' | '\t' | '\n') {
                    rest = separators.skip_blanks(rest);
                    self.is_ending |= self.current.is_started();
                } else {
                    rest = &rest[first.len_utf8()..];
                    self.is_ending = false;
                    self.finish_field()?;
                }
            } else {
                let end = separators.first_in(rest);
                let (text, after) = rest.split_at(end.unwrap_or(rest.len()));
                self.add(text, nature, production)?;
                rest = after;
            }
        }
        Ok(())
    }

    /// Passe d'un paramètre de `$@` au suivant.
    pub(super) fn separate(
        &mut self,
        is_quoted: bool,
        production: &mut Production,
    ) -> Result<(), LimitExceeded> {
        if self.separators.is_none() {
            let nature = if is_quoted {
                Nature::Protected
            } else {
                Nature::Plain
            };
            self.add(" ", nature, production)
        } else if is_quoted {
            self.is_ending = false;
            self.finish_field()
        } else {
            self.is_ending |= self.current.is_started();
            Ok(())
        }
    }

    pub(super) fn finish(mut self) -> Result<Vec<Field>, LimitExceeded> {
        if self.current.is_started() {
            self.finish_field()?;
        }
        Ok(self.done)
    }

    /// Motif donné par un développement sans découpage.
    pub(super) fn into_pattern(mut self) -> PatternText {
        self.copy_whole();
        self.current.text
    }

    /// Texte d'un développement sans découpage.
    pub(super) fn into_text(self) -> SharedText {
        if let Some((value, _)) = self.whole {
            return value;
        }
        SharedText::counted(self.current.text.into_text(), self.characters)
    }

    /// Un nouveau texte arrive : le mot fini par un blanc est clos.
    fn settle(&mut self) -> Result<(), LimitExceeded> {
        if std::mem::take(&mut self.is_ending) {
            self.finish_field()?;
        }
        Ok(())
    }

    fn finish_field(&mut self) -> Result<(), LimitExceeded> {
        // Au plus tôt : un texte de 1 Mio ne doit pas donner un million de mots.
        if self.done.len() >= MAX_WORDS {
            return Err(WORD_LIMIT);
        }
        self.done.push(std::mem::take(&mut self.current));
        Ok(())
    }
}
