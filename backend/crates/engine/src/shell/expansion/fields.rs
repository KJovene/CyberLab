//! Découpage en mots de ce que les développements produisent.

use std::collections::BTreeSet;
use std::rc::Rc;

use super::pattern_text::PatternText;
use super::scope::Production;
use crate::limits::LimitExceeded;
use crate::shell::SharedText;

/// Mots d'une commande, son nom compris.
pub(super) const MAX_WORDS: usize = 4096;
pub(super) const WORD_LIMIT: LimitExceeded =
    LimitExceeded::new("nombre de mots d'une commande", MAX_WORDS as u64);

/// Caractères d'`IFS` : ceux qui séparent les mots.
#[derive(Debug)]
pub(crate) struct Separators {
    written: SharedText,
    characters: BTreeSet<char>,
}

impl Separators {
    pub(super) fn new(written: SharedText) -> Self {
        Self {
            characters: written.chars().collect(),
            written,
        }
    }

    /// Lus dans cette même valeur d'`IFS`.
    pub(super) fn are_from(&self, written: &SharedText) -> bool {
        self.written.is_same(written)
    }

    fn contains(&self, character: char) -> bool {
        self.characters.contains(&character)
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
    done: Vec<Field>,
    current: Field,
    /// Un blanc vient de finir le mot en cours ; le suivant ne commence que s'il y a du texte.
    is_ending: bool,
}

impl Fields {
    pub(super) fn split_on(separators: Rc<Separators>) -> Self {
        Self {
            separators: Some(separators),
            ..Self::unsplit()
        }
    }

    /// Un seul mot, quoi qu'il contienne.
    pub(super) fn unsplit() -> Self {
        Self {
            separators: None,
            done: Vec::new(),
            current: Field::default(),
            is_ending: false,
        }
    }

    /// Ajoute du texte d'un seul tenant.
    pub(super) fn add(
        &mut self,
        text: &str,
        is_protected: bool,
        production: &mut Production,
    ) -> Result<(), LimitExceeded> {
        self.add_counted(text, text.chars().count() as u64, is_protected, production)
    }

    /// Ajoute du texte dont la longueur en caractères est déjà connue.
    pub(super) fn add_counted(
        &mut self,
        text: &str,
        characters: u64,
        is_protected: bool,
        production: &mut Production,
    ) -> Result<(), LimitExceeded> {
        self.settle()?;
        self.current.is_quoted |= is_protected;
        if text.is_empty() {
            return Ok(());
        }
        production.add(characters)?;
        self.current.text.push(text, is_protected);
        Ok(())
    }

    /// Ajoute une valeur développée hors guillemets : découpée selon `IFS`, et encore soumise aux motifs.
    pub(super) fn add_split(
        &mut self,
        value: &str,
        production: &mut Production,
    ) -> Result<(), LimitExceeded> {
        let separators = match &self.separators {
            Some(separators) if !separators.characters.is_empty() => Rc::clone(separators),
            _ => return self.add(value, false, production),
        };
        let mut rest = value;
        while let Some(first) = rest.chars().next() {
            if separators.contains(first) {
                rest = &rest[first.len_utf8()..];
                // Plusieurs blancs de suite ne séparent qu'une fois ; tout autre séparateur finit un mot, même vide.
                if matches!(first, ' ' | '\t' | '\n') {
                    self.is_ending |= self.current.is_started();
                } else {
                    self.is_ending = false;
                    self.finish_field()?;
                }
            } else {
                let end = rest.find(|character| separators.contains(character));
                let (text, after) = rest.split_at(end.unwrap_or(rest.len()));
                self.add(text, false, production)?;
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
            self.add(" ", is_quoted, production)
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

    /// Texte d'un développement sans découpage.
    pub(super) fn into_text(self) -> PatternText {
        self.current.text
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
