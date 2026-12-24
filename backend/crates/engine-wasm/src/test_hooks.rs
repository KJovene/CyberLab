//! Ce que seuls les tests utilisent, dans un module à part (`scripts/build-wasm.sh --testing`).

use cyberlab_engine::mission::Mission;
use cyberlab_missions::testing::{disks::disk_hashes, trial_mission};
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

    /// Empreinte du disque de chaque machine, comparée au corpus.
    #[wasm_bindgen(unchecked_return_type = "Record<string, string>")]
    pub fn disks(&self) -> Result<JsValue, JsError> {
        Ok(to_js(&disk_hashes(self.run().world()))?)
    }

    /// Arrête le moteur comme le ferait une erreur interne pendant une commande.
    #[allow(clippy::panic)]
    pub fn crash(&mut self) {
        panic!("arrêt provoqué par un test");
    }
}

/// La mission d'essai du corpus, absente du registre du jeu.
pub(crate) fn test_mission(id: &str) -> Option<&'static dyn Mission> {
    trial_mission().ok().filter(|mission| mission.id() == id)
}
