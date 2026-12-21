//! Lecture et écriture des nombres d'une partie enregistrée.

use serde_json::Value;

#[test]
fn un_decimal_relu_puis_reecrit_garde_sa_valeur() {
    let saved = r#"{"poids":1.3399999999999999}"#;
    let value: Value = serde_json::from_str(saved).unwrap();
    assert_eq!(value.to_string(), saved);
}
