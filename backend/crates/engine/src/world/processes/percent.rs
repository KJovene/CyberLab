use std::fmt;

/// Mémoire d'une machine, en Kio.
const TOTAL_MEMORY_KB: u64 = 2_013_920;

/// Pourcentage tel que `ps` l'affiche, gardé en dixièmes. Plusieurs processeurs peuvent dépasser 100.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub struct Percent(u32);

impl Percent {
    /// `973` dixièmes : 97,3 %.
    pub const fn tenths(tenths: u32) -> Self {
        Self(tenths)
    }

    /// Part de la mémoire de la machine, tronquée au dixième comme dans procps.
    pub fn of_memory(resident_kb: u64) -> Self {
        let tenths = resident_kb.saturating_mul(1_000) / TOTAL_MEMORY_KB;
        Self(u32::try_from(tenths).unwrap_or(u32::MAX))
    }

    /// Mémoire résidente, en Kio, que représente cette part.
    pub(super) fn as_resident_kb(self) -> u64 {
        (self.as_f64() / 100.0 * TOTAL_MEMORY_KB as f64).round() as u64
    }

    pub const fn in_tenths(self) -> u32 {
        self.0
    }

    /// Partie entière.
    pub const fn whole(self) -> u32 {
        self.0 / 10
    }

    /// Le même nombre à virgule que dans le moteur TypeScript : les calculs qui en partent ont ses arrondis.
    pub(super) fn as_f64(self) -> f64 {
        f64::from(self.0) / 10.0
    }
}

impl fmt::Display for Percent {
    /// Un chiffre après le point : `97.3`.
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}.{}", self.whole(), self.0 % 10)
    }
}
