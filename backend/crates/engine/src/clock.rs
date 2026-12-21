//! Horloge simulée d'une partie.

const STEP_MS: i64 = 1_000;

/// Horloge d'une partie : la date de son début, avancée d'une seconde par action journalisée.
///
/// L'heure ne dépend que de ces deux valeurs : un rejeu affiche les mêmes dates et crée les mêmes fichiers.
#[derive(Debug, Clone)]
pub struct SimClock {
    start_ms: i64,
    steps: u64,
}

impl SimClock {
    /// `start_ms` : millisecondes depuis 1970 (UTC).
    pub fn new(start_ms: i64) -> Self {
        Self { start_ms, steps: 0 }
    }

    /// Heure simulée, en millisecondes depuis 1970 (UTC).
    pub fn now_ms(&self) -> i64 {
        let steps = i64::try_from(self.steps).unwrap_or(i64::MAX);
        self.start_ms.saturating_add(steps.saturating_mul(STEP_MS))
    }

    /// Place l'horloge à `steps` pas du début (nombre d'actions journalisées).
    pub fn rewind(&mut self, steps: u64) {
        self.steps = steps;
    }
}

#[cfg(test)]
mod tests {
    use super::SimClock;

    /// 8 décembre 2026, 13 h 32 UTC.
    const START_MS: i64 = 1_796_736_720_000;

    #[test]
    fn part_de_la_date_de_debut_et_avance_d_une_seconde_par_pas() {
        let mut clock = SimClock::new(START_MS);
        assert_eq!(clock.now_ms(), START_MS);
        clock.rewind(1);
        assert_eq!(clock.now_ms(), START_MS + 1_000);
        clock.rewind(3);
        assert_eq!(clock.now_ms(), START_MS + 3_000);
    }

    #[test]
    fn revient_a_un_nombre_de_pas_depuis_le_debut() {
        let mut clock = SimClock::new(START_MS);
        clock.rewind(5);
        clock.rewind(1);
        assert_eq!(clock.now_ms(), START_MS + 1_000);
        clock.rewind(0);
        assert_eq!(clock.now_ms(), START_MS);
    }

    #[test]
    fn une_date_demesuree_ne_deborde_pas() {
        let mut clock = SimClock::new(i64::MAX);
        clock.rewind(u64::MAX);
        assert_eq!(clock.now_ms(), i64::MAX);
    }
}
