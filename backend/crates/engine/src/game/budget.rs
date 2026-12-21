/// Temps accordé à un rejeu. Le moteur ne lit pas l'heure : celui qui lance le rejeu la mesure.
pub trait Budget {
    fn exhausted(&self) -> bool;
}

/// Rejeu sans limite, pour le joueur qui rouvre sa partie.
#[derive(Debug, Clone, Copy)]
pub struct Unlimited;

impl Budget for Unlimited {
    fn exhausted(&self) -> bool {
        false
    }
}
