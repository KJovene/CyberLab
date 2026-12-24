//! Compte rendu d'un arrêt interne (« panic ») dans la console du navigateur.

use std::panic::{self, PanicHookInfo};

use wasm_bindgen::prelude::wasm_bindgen;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console, js_name = error)]
    fn log_error(text: &str);
}

/// Écrit seulement l'endroit du code, comme le serveur : le message peut citer une ligne tapée, donc un mot de passe.
pub(crate) fn hide_messages() {
    panic::set_hook(Box::new(|details| log_error(&report(details))));
}

fn report(details: &PanicHookInfo<'_>) -> String {
    match details.location() {
        Some(location) => format!("[cyberlab] Arrêt interne à {location}."),
        None => "[cyberlab] Arrêt interne.".to_owned(),
    }
}
