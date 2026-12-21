/// Rang d'un joueur, d'après son XP totale.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rank {
    pub id: &'static str,
    pub label: &'static str,
    /// XP à partir de laquelle on l'obtient.
    pub min_xp: u32,
}

const RANKS: [Rank; 5] = [
    Rank::new("recrue", "Recrue", 0),
    Rank::new("apprenti", "Apprenti", 150),
    Rank::new("analyste", "Analyste", 400),
    Rank::new("pentesteur", "Pentesteur", 800),
    Rank::new("expert", "Expert", 1500),
];

impl Rank {
    const fn new(id: &'static str, label: &'static str, min_xp: u32) -> Self {
        Self { id, label, min_xp }
    }
}

/// Place d'un joueur entre deux rangs.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RankPosition {
    pub current: Rank,
    /// `None` au dernier rang.
    pub next: Option<Rank>,
    /// Chemin parcouru jusqu'au rang suivant, de 0 à 1.
    pub progress: f64,
}

impl RankPosition {
    pub fn of(total_xp: u32) -> Self {
        let reached = RANKS.iter().rposition(|rank| rank.min_xp <= total_xp);
        let index = reached.unwrap_or(0);
        let current = RANKS[index];
        let next = RANKS.get(index + 1).copied();
        let progress = next.map_or(1.0, |next| {
            f64::from(total_xp - current.min_xp) / f64::from(next.min_xp - current.min_xp)
        });
        Self {
            current,
            next,
            progress,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn le_rang_suit_l_xp_totale() {
        for (xp, current, next, progress) in [
            (0, "recrue", Some("apprenti"), 0.0),
            (90, "recrue", Some("apprenti"), 0.6),
            (149, "recrue", Some("apprenti"), 149.0 / 150.0),
            (150, "apprenti", Some("analyste"), 0.0),
            (600, "analyste", Some("pentesteur"), 0.5),
            (1499, "pentesteur", Some("expert"), 699.0 / 700.0),
            (1500, "expert", None, 1.0),
            (9999, "expert", None, 1.0),
        ] {
            let position = RankPosition::of(xp);
            assert_eq!(position.current.id, current, "{xp}");
            assert_eq!(position.next.map(|rank| rank.id), next, "{xp}");
            assert_eq!(position.progress, progress, "{xp}");
        }
    }
}
