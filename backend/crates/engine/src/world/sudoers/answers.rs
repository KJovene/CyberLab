use std::cell::Cell;

/// Place d'une entrée : sa règle, son groupe de commandes, puis elle dans ce groupe.
pub(super) type Position = (usize, usize, usize);

/// Demandes retenues. Des `sudo` imbriqués en font une différente chacun.
const MAX_ANSWERS: usize = 16;
/// Une demande plus longue n'est pas retenue.
const MAX_WORDS: usize = 32;
pub(super) const MAX_CHARACTERS: usize = 1024;

/// Dernières demandes faites aux mêmes règles, et l'entrée qui répond à chacune.
#[derive(Default)]
pub(super) struct Answers(Cell<Vec<Answer>>);

#[derive(Clone)]
struct Answer {
    argv: Vec<String>,
    target: String,
    position: Option<Position>,
}

impl Clone for Answers {
    fn clone(&self) -> Self {
        let known = self.0.take();
        self.0.set(known.clone());
        Self(Cell::new(known))
    }
}

impl Answers {
    /// Réponse à une demande déjà faite ; `None` si elle est nouvelle.
    pub(super) fn find(&self, argv: &[String], target: &str) -> Option<Option<Position>> {
        let known = self.0.take();
        let is_same = |answer: &&Answer| answer.target == target && answer.argv == argv;
        let found = known.iter().find(is_same).map(|answer| answer.position);
        self.0.set(known);
        found
    }

    pub(super) fn keep(&self, argv: &[String], target: &str, position: Option<Position>) {
        let characters: usize = argv.iter().map(String::len).sum();
        if argv.len() > MAX_WORDS || characters + target.len() > MAX_CHARACTERS {
            return;
        }
        let mut known = self.0.take();
        if known.len() == MAX_ANSWERS {
            known.remove(0);
        }
        known.push(Answer {
            argv: argv.to_vec(),
            target: target.to_owned(),
            position,
        });
        self.0.set(known);
    }
}

impl std::fmt::Debug for Answers {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("Answers")
    }
}
