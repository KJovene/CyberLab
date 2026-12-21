//! Passage des données entre Rust et JavaScript, par du texte JSON.
//!
//! C'est le format des sauvegardes : rien ne change en route, pas même une clé `__proto__`, qu'une conversion objet
//! par objet (`serde-wasm-bindgen`) prendrait pour le prototype de l'objet.

use js_sys::JSON;
use serde::Serialize;
use serde::de::DeserializeOwned;
use wasm_bindgen::JsValue;

use crate::error::FacadeError;

pub fn to_js(value: &(impl Serialize + ?Sized)) -> Result<JsValue, FacadeError> {
    let text = serde_json::to_string(value).map_err(|_| FacadeError::UnreadableResult)?;
    JSON::parse(&text).map_err(|_| FacadeError::UnreadableResult)
}

/// `None` si la valeur n'a pas de forme JSON, ou pas celle d'un `T`.
pub fn from_js<T: DeserializeOwned>(value: &JsValue) -> Option<T> {
    let text = JSON::stringify(value).ok()?.as_string()?;
    serde_json::from_str(&text).ok()
}
