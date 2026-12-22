/// Ensemble de valeurs décrit par des intervalles, bornes comprises. Une recherche n'en examine que quelques-uns,
/// quel que soit leur nombre.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct RangeSet<T> {
    /// Dans l'ordre croissant, sans recouvrement.
    ranges: Vec<(T, T)>,
}

impl<T: Copy + Ord> RangeSet<T> {
    /// Un intervalle dont les bornes sont inversées est vide.
    pub(super) fn new(mut ranges: Vec<(T, T)>) -> Self {
        ranges.retain(|(first, last)| first <= last);
        ranges.sort_unstable();
        ranges.dedup_by(|next, previous| {
            let overlaps = next.0 <= previous.1;
            if overlaps {
                previous.1 = previous.1.max(next.1);
            }
            overlaps
        });
        Self { ranges }
    }

    pub(super) fn contains(&self, value: T) -> bool {
        let started = self.ranges.partition_point(|(first, _)| *first <= value);
        let last_started = self.ranges[..started].last();
        last_started.is_some_and(|(_, last)| value <= *last)
    }
}
