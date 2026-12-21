//! Ce que seuls les tests utilisent, dans un module à part (`scripts/build-wasm.sh --testing`).

use wasm_bindgen::prelude::{JsError, JsValue, wasm_bindgen};

use crate::GameSession;
use crate::json::to_js;

#[wasm_bindgen]
impl GameSession {
    /// Événements de la partie, comparés au corpus.
    #[wasm_bindgen(unchecked_return_type = "unknown[]")]
    pub fn events(&self) -> Result<JsValue, JsError> {
        Ok(to_js(self.run().events())?)
    }

    /// Arrête le moteur comme le ferait une erreur interne pendant une commande.
    #[allow(clippy::panic)]
    pub fn crash(&mut self) {
        panic!("arrêt provoqué par un test");
    }
}
