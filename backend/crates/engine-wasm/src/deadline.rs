//! Temps laissé à une ligne tapée, avec l'horloge du navigateur : le moteur n'en a pas.

use cyberlab_engine::limits::Budget;
use wasm_bindgen::prelude::wasm_bindgen;

/// Durée d'une ligne, en millisecondes. Les limites comptées par le moteur l'arrêtent presque toujours avant.
const MAX_DURATION_MS: f64 = 3_000.0;
pub(crate) const NOTICE: &str =
    "bash: (CyberLab) ligne annulée au bout de 3 secondes : rien de ce qu'elle a fait n'est gardé";

#[wasm_bindgen]
extern "C" {
    /// Millisecondes depuis l'ouverture de la page. Contrairement à la date, elle ne recule jamais.
    #[wasm_bindgen(js_namespace = performance)]
    fn now() -> f64;
}

/// S'épuise 3 secondes après sa création.
pub(crate) struct Deadline {
    end_ms: f64,
}

impl Deadline {
    pub(crate) fn of_a_line() -> Self {
        Self {
            end_ms: now() + MAX_DURATION_MS,
        }
    }
}

impl Budget for Deadline {
    fn exhausted(&self) -> bool {
        now() > self.end_ms
    }
}
