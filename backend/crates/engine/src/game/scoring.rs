use crate::mission::Mission;

const PERCENT_LOST_PER_HINT: u32 = 10;
const LOWEST_PERCENT: u32 = 50;
const EXTRA_PATH_PERCENT: u32 = 25;
const FIX_PERCENT: u32 = 50;
/// Correction validée après avoir vu le correctif de référence.
const REVEALED_FIX_PERCENT: u32 = 25;
const HARDENING_PERCENT: u32 = 10;

/// Barème d'une mission.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScoringRules {
    base_xp: u32,
    /// Chemins que la mission définit encore.
    paths: Vec<&'static str>,
    /// Renforcements que la mission définit.
    hardening_tests: u32,
}

/// Progression acquise sur une mission, toutes parties réussies confondues. Elle ne diminue jamais.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MissionProgress {
    best_run_xp: u32,
    paths_found: Vec<String>,
    fix: Option<FixProgress>,
}

/// Correction validée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FixProgress {
    /// Le correctif de référence a été affiché avant la validation.
    revealed_before: bool,
    /// Meilleur nombre de renforcements.
    hardening: u32,
}

/// Ce qui compte d'une partie dont le flag est validé.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CapturedRun {
    hints_used: u32,
    paths: Vec<String>,
    fix: Option<FixProgress>,
}

impl ScoringRules {
    pub fn new(base_xp: u32, paths: Vec<&'static str>, hardening_tests: u32) -> Self {
        Self {
            base_xp,
            paths,
            hardening_tests,
        }
    }

    /// Barème d'une mission. La correction n'est pas encore portée : aucun renforcement.
    pub fn of(mission: &'static dyn Mission) -> Self {
        let paths = mission.paths().iter().map(|path| path.id()).collect();
        Self::new(mission.base_xp(), paths, 0)
    }

    /// Progression après une partie réussie : la meilleure partie, tous les chemins trouvés, la meilleure
    /// correction.
    pub fn merge(&self, previous: Option<&MissionProgress>, run: &CapturedRun) -> MissionProgress {
        let mut progress = previous.cloned().unwrap_or_default();
        progress.best_run_xp = progress.best_run_xp.max(self.run_xp(run.hints_used));
        for path in &run.paths {
            if !progress.paths_found.contains(path) {
                progress.paths_found.push(path.clone());
            }
        }
        progress.fix = match (progress.fix, run.fix) {
            (Some(before), Some(now)) => Some(before.best_with(now)),
            (before, now) => before.or(now),
        };
        progress
    }

    /// XP d'une progression : la meilleure partie, 25 % de la base par chemin supplémentaire, 50 % pour la
    /// correction (25 % si la référence a été vue avant) et 10 % par renforcement.
    pub fn xp(&self, progress: &MissionProgress) -> u32 {
        let still_defined = |path: &&String| self.paths.contains(&path.as_str());
        let paths = progress.paths_found.iter().filter(still_defined).count() as u32;
        let extra_paths = paths.saturating_sub(1) * self.percent_of_base(EXTRA_PATH_PERCENT);
        let fix = progress.fix.map_or(0, |fix| self.fix_xp(fix));
        progress.best_run_xp + extra_paths + fix
    }

    /// XP d'une partie : 10 % de moins par indice, jamais sous la moitié.
    fn run_xp(&self, hints_used: u32) -> u32 {
        let lost = hints_used.saturating_mul(PERCENT_LOST_PER_HINT);
        self.percent_of_base(100_u32.saturating_sub(lost).max(LOWEST_PERCENT))
    }

    fn fix_xp(&self, fix: FixProgress) -> u32 {
        let percent = if fix.revealed_before {
            REVEALED_FIX_PERCENT
        } else {
            FIX_PERCENT
        };
        let hardening = fix.hardening.min(self.hardening_tests);
        self.percent_of_base(percent) + hardening * self.percent_of_base(HARDENING_PERCENT)
    }

    /// Part de la base, arrondie au plus proche.
    fn percent_of_base(&self, percent: u32) -> u32 {
        (self.base_xp * percent + 50) / 100
    }
}

impl MissionProgress {
    pub fn new(best_run_xp: u32, paths_found: Vec<String>, fix: Option<FixProgress>) -> Self {
        Self {
            best_run_xp,
            paths_found,
            fix,
        }
    }

    /// XP de la meilleure partie, sans les bonus.
    pub fn best_run_xp(&self) -> u32 {
        self.best_run_xp
    }

    pub fn paths_found(&self) -> &[String] {
        &self.paths_found
    }

    pub fn fix(&self) -> Option<FixProgress> {
        self.fix
    }
}

impl FixProgress {
    pub fn new(revealed_before: bool, hardening: u32) -> Self {
        Self {
            revealed_before,
            hardening,
        }
    }

    pub fn revealed_before(self) -> bool {
        self.revealed_before
    }

    pub fn hardening(self) -> u32 {
        self.hardening
    }

    fn best_with(self, other: Self) -> Self {
        Self {
            revealed_before: self.revealed_before && other.revealed_before,
            hardening: self.hardening.max(other.hardening),
        }
    }
}

impl CapturedRun {
    pub fn new(hints_used: u32, paths: Vec<String>, fix: Option<FixProgress>) -> Self {
        Self {
            hints_used,
            paths,
            fix,
        }
    }
}
