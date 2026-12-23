use std::rc::Rc;

use super::arithmetic::ArithmeticWork;
use super::fields::Separators;
use super::removal::PatternWork;
use crate::limits::LimitExceeded;
use crate::shell::SharedText;
use crate::shell::reading_work::ReadingWork;
use crate::shell::stop::Stop;
use crate::vfs::{Credentials, Vfs};
use crate::world::Pid;

/// Caractères produits pour une commande. C'est aussi la plus longue valeur qu'une affectation peut donner.
const MAX_PRODUCED: u64 = 1024 * 1024;
const PRODUCED_LIMIT: LimitExceeded = LimitExceeded::new(
    "nombre de caractères produits par le développement d'une commande",
    MAX_PRODUCED,
);

/// Ce que le développement des mots demande au shell qui les exécute.
pub(crate) trait ExpansionScope {
    fn variable(&self, name: &str) -> Option<&SharedText>;

    /// `${X:=valeur}`
    fn set_variable(&mut self, name: &str, value: SharedText) -> Result<(), Stop>;

    /// `$0`, `$1`…
    fn parameters(&self) -> &Parameters;

    /// `$?`
    fn last_status(&self) -> u8;

    /// `$$` ; `None` si le shell n'a pas de numéro.
    fn shell_pid(&self) -> Option<Pid>;

    /// Dossier courant.
    fn directory(&self) -> &str;

    /// Dossier personnel, même si `HOME` a changé.
    fn home(&self) -> &str;

    /// Utilisateur du shell : un motif ne voit que les dossiers qu'il peut lire.
    fn credentials(&self) -> &Credentials;

    fn files(&self) -> &Vfs;

    /// Exécute `$(…)` et rend sa sortie, sans ses derniers retours à la ligne.
    fn substitute(&mut self, source: &str) -> Result<SharedText, Stop>;

    /// À appeler dans toute boucle dont le joueur choisit la longueur.
    fn check_budget(&self) -> Result<(), Stop>;

    /// Compte un travail que la référence fait sans le compter, en caractères : voir
    /// [`LineWork::charge_uncounted`](crate::limits::LineWork::charge_uncounted). À appeler avant de le faire.
    fn charge(&mut self, characters: u64) -> Result<(), Stop>;

    /// Ce que la ligne peut encore faire de ce travail.
    fn work_left(&self) -> u64;

    /// Texte produit pour la commande en cours : tous ses mots, ses redirections et ses affectations.
    fn production(&mut self) -> &mut Production;

    /// Travail de toute la ligne tapée.
    fn work(&mut self) -> &mut ExpansionWork;
}

/// `$0` et paramètres positionnels d'un shell.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Parameters {
    zero: SharedText,
    positional: Vec<SharedText>,
}

impl Parameters {
    /// Ceux de l'invite : `bash`, sans aucun paramètre.
    pub(crate) fn of_prompt() -> Self {
        Self::new("bash", Vec::new())
    }

    pub(crate) fn new(zero: impl Into<SharedText>, positional: Vec<SharedText>) -> Self {
        Self {
            zero: zero.into(),
            positional,
        }
    }

    /// Ceux d'un script lancé avec `arguments`.
    pub(crate) fn of_script(zero: impl Into<SharedText>, arguments: &[String]) -> Self {
        let positional = arguments.iter().map(|argument| argument.as_str().into());
        Self::new(zero, positional.collect())
    }

    pub(crate) fn zero(&self) -> &SharedText {
        &self.zero
    }

    /// `$1`, `$2`…
    pub(crate) fn positional(&self) -> &[SharedText] {
        &self.positional
    }
}

/// Texte déjà produit en développant une commande.
#[derive(Debug, Default)]
pub(crate) struct Production {
    characters: u64,
}

impl Production {
    pub(super) fn add(&mut self, characters: u64) -> Result<(), LimitExceeded> {
        self.characters += characters;
        if self.characters > MAX_PRODUCED {
            return Err(PRODUCED_LIMIT);
        }
        Ok(())
    }
}

/// Ce qu'une ligne tapée a déjà coûté en calculs, en motifs et en lecture, toutes commandes comprises.
#[derive(Debug, Default)]
pub(crate) struct ExpansionWork {
    pub(super) arithmetic: ArithmeticWork,
    pub(super) patterns: PatternWork,
    pub(in crate::shell) reading: ReadingWork,
    /// Derniers séparateurs lus dans `IFS` : une boucle ne les relit pas à chaque mot.
    pub(super) separators: Option<Rc<Separators>>,
}
