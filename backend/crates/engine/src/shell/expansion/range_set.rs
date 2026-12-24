/// Ensemble de valeurs décrit par des intervalles, bornes comprises. Une recherche n'en examine que quelques-uns,
/// quel que soit leur nombre.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct RangeSet<T> {
    /// Dans l'ordre croissant, sans recouvrement.
    ranges: Vec<(T, T)>,
    /// Intervalles donnés, avant d'être réunis.
    given: u64,
}

impl<T: Copy + Ord> RangeSet<T> {
    /// Un intervalle dont les bornes sont inversées est vide.
    pub(super) fn new(mut ranges: Vec<(T, T)>) -> Self {
        let given = ranges.len() as u64;
        ranges.retain(|(first, last)| first <= last);
        ranges.sort_unstable();
        ranges.dedup_by(|next, previous| {
            let overlaps = next.0 <= previous.1;
            if overlaps {
                previous.1 = previous.1.max(next.1);
            }
            overlaps
        });
        Self { ranges, given }
    }

    /// Comparaisons d'une recherche, au plus.
    pub(super) fn comparisons(&self) -> u64 {
        let halvings = self.ranges.len().checked_ilog2();
        halvings.map_or(0, |halvings| u64::from(halvings) + 1)
    }

    /// Comparaisons faites pour ranger les intervalles donnés, environ.
    pub(super) fn cost_of_sorting(&self) -> u64 {
        self.given * u64::from(self.given.checked_ilog2().unwrap_or(0))
    }

    pub(super) fn contains(&self, value: T) -> bool {
        let started = self.ranges.partition_point(|(first, _)| *first <= value);
        let last_started = self.ranges[..started].last();
        last_started.is_some_and(|(_, last)| value <= *last)
    }
}
