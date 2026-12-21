//! Compte rendu d'un arrêt interne, lu sur la vraie sortie d'erreur d'un autre processus.

#![allow(clippy::panic, clippy::unwrap_used)]

use std::process::Command;
use std::thread;

const PLAYER_LINE: &str = "curl -d pass=secret";

#[test]
#[ignore = "lancé par l'autre test"]
fn arret_interne() {
    cyberlab_api::panics::hide_messages();
    let crashed = thread::spawn(|| panic!("ligne : {PLAYER_LINE}")).join();
    assert!(crashed.is_err());
}

#[test]
fn un_arret_interne_ne_cite_jamais_le_joueur() {
    let output = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "arret_interne", "--ignored", "--nocapture"])
        .output()
        .unwrap();
    assert!(output.status.success());
    let errors = String::from_utf8(output.stderr).unwrap();
    assert!(errors.contains("[cyberlab] Arrêt interne à "), "{errors}");
    assert!(errors.contains("panics.rs"), "{errors}");
    assert!(!errors.contains(PLAYER_LINE), "{errors}");
}
