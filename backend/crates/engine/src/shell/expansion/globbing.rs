//! Motifs de chemins : `*.txt`, `logs/[ab]*`.

use super::pattern::Pattern;
use super::pattern_text::PatternText;
use super::scope::ExpansionScope;
use crate::limits::{LimitExceeded, cost};
use crate::shell::stop::Stop;
use crate::vfs::{NodeKind, Vfs};

/// Chemins trouvés par un motif, étages intermédiaires compris.
const MAX_MATCHES: usize = 1000;
const MATCH_LIMIT: LimitExceeded =
    LimitExceeded::new("nombre de chemins trouvés par un motif", MAX_MATCHES as u64);
/// Comparaisons de noms entre deux vérifications du budget.
const NAMES_PER_CHECK: usize = 64;

/// Travail de lire un caractère du motif : voir [`ExpansionScope::charge`].
const COMPILED_COST: u64 = 2;
/// Comparaisons d'un caractère au motif, pour une unité de travail.
const COMPARISONS_PER_UNIT: u64 = 4;
/// Travail de chercher un nœud, en plus de lire son chemin.
const PATH_COST: u64 = 40;
/// Travail de prendre un nom dans un dossier, en comparaisons.
const NAME_COST: u64 = 32;

/// Travail d'une recherche dans un dossier, en comparaisons. Un seul dossier peut dépasser la limite de toute la ligne.
struct Work {
    comparisons: u64,
    allowed: u64,
}

impl Work {
    fn new(units_left: u64) -> Self {
        Self {
            comparisons: 0,
            allowed: units_left * COMPARISONS_PER_UNIT,
        }
    }

    fn add(&mut self, comparisons: u64) {
        self.comparisons += comparisons;
    }

    fn compare(&mut self) -> Result<(), Stop> {
        self.comparisons += 1;
        if self.comparisons > self.allowed {
            return Err(Stop::WorkExhausted);
        }
        Ok(())
    }

    /// En unités de travail, arrondies au-dessus.
    fn done(&self) -> u64 {
        self.comparisons.div_ceil(COMPARISONS_PER_UNIT)
    }
}

/// Travail de chercher `name` dans un dossier et de noter son chemin.
fn cost_of_path(directory: &str, name: &str) -> u64 {
    PATH_COST + cost::read(directory.len() + name.len())
}

/// Chemin déjà trouvé pour les premiers étages d'un motif.
struct Found {
    path: String,
    /// Écrit comme le motif : relatif s'il l'est.
    shown: String,
}

/// Chemins existants qui correspondent au motif, triés étage par étage comme bash (`a/x` avant `a-b/x`). Un nom caché
/// ne correspond qu'à un motif qui commence par un point ; un dossier illisible ne donne rien.
pub(super) fn matching_paths(
    pattern: &PatternText,
    scope: &mut dyn ExpansionScope,
) -> Result<Vec<String>, Stop> {
    scope.charge(pattern.size() as u64 * COMPILED_COST)?;
    let mut stages = pattern.path_components();
    let is_absolute = pattern.first().is_some_and(|(c, _)| c == '/');
    let start = if is_absolute {
        stages.remove(0);
        Found {
            path: "/".to_owned(),
            shown: "/".to_owned(),
        }
    } else {
        Found {
            path: scope.directory().to_owned(),
            shown: String::new(),
        }
    };
    let mut found = vec![start];
    let last = stages.len().saturating_sub(1);
    for (index, stage) in stages.iter().enumerate() {
        let is_last = index == last;
        let mut next = Vec::new();
        if stage.has_wildcard() {
            let stage = WildcardStage::new(stage, is_last);
            for directory in &found {
                let mut work = Work::new(scope.work_left());
                let searched = stage.search(directory, scope, &mut work, &mut next);
                scope.charge(work.done())?;
                searched?;
            }
        } else {
            let name = stage.text();
            for directory in &found {
                scope.check_budget()?;
                scope.charge(cost_of_path(&directory.path, &name))?;
                next.extend(named_child(directory, &name, is_last, scope));
            }
        }
        found = next;
    }
    Ok(found.into_iter().map(|found| found.shown).collect())
}

/// Étage qui contient un joker.
struct WildcardStage {
    pattern: Pattern,
    accepts_hidden: bool,
    is_last: bool,
}

impl WildcardStage {
    fn new(text: &PatternText, is_last: bool) -> Self {
        Self {
            pattern: Pattern::compile(text),
            accepts_hidden: text.first().is_some_and(|(c, _)| c == '.'),
            is_last,
        }
    }

    /// Ajoute à `matches` ce qui correspond dans un dossier.
    fn search(
        &self,
        directory: &Found,
        scope: &dyn ExpansionScope,
        work: &mut Work,
        matches: &mut Vec<Found>,
    ) -> Result<(), Stop> {
        scope.check_budget()?;
        work.add(cost_of_path(&directory.path, "") * COMPARISONS_PER_UNIT);
        if !is_directory(&directory.path, scope) {
            return Ok(());
        }
        let names = scope.files().list(&directory.path, scope.credentials());
        for (index, name) in names.unwrap_or_default().into_iter().enumerate() {
            if index % NAMES_PER_CHECK == NAMES_PER_CHECK - 1 {
                scope.check_budget()?;
            }
            if name.starts_with('.') && !self.accepts_hidden {
                continue;
            }
            let characters: Vec<char> = name.chars().collect();
            work.add(NAME_COST + characters.len() as u64);
            let mut count = || work.compare();
            if !self.pattern.matches_within(&characters, &mut count)? {
                continue;
            }
            work.add(cost_of_path(&directory.path, name) * COMPARISONS_PER_UNIT);
            let path = format!("{}/{name}", directory.path.trim_end_matches('/'));
            if !self.is_last && !is_directory(&path, scope) {
                continue;
            }
            if matches.len() >= MAX_MATCHES {
                return Err(MATCH_LIMIT.into());
            }
            matches.push(directory.child(path, name, self.is_last));
        }
        Ok(())
    }
}

/// Étage sans joker : le nom lui-même, s'il existe. Avant le dernier étage, il faut un dossier.
fn named_child(
    directory: &Found,
    name: &str,
    is_last: bool,
    scope: &dyn ExpansionScope,
) -> Option<Found> {
    let path = Vfs::resolve(
        &directory.path,
        if name.is_empty() { "." } else { name },
        "/",
    );
    let exists = scope.files().lstat(&path, scope.credentials()).is_ok();
    let is_accepted = is_directory(&path, scope) || (is_last && exists);
    is_accepted.then(|| directory.child(path, name, is_last))
}

impl Found {
    fn child(&self, path: String, name: &str, is_last: bool) -> Self {
        let separator = if is_last { "" } else { "/" };
        Self {
            path,
            shown: format!("{}{name}{separator}", self.shown),
        }
    }
}

fn is_directory(path: &str, scope: &dyn ExpansionScope) -> bool {
    let info = scope.files().stat(path, scope.credentials());
    info.is_ok_and(|info| info.kind() == NodeKind::Directory)
}
