//! Compte rendu d'un arrêt interne, lu sur la vraie sortie d'erreur d'un autre processus.

#![allow(clippy::panic, clippy::unwrap_used)]

use std::net::TcpListener;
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

#[test]
fn le_programme_masque_ses_arrets_internes_des_son_demarrage() {
    let folder = tempfile::tempdir().unwrap();
    let port = {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.local_addr().unwrap().port()
    };
    // Sans lecteur, la première ligne écrite par le serveur provoque un arrêt interne.
    let (reader, writer) = std::io::pipe().unwrap();
    drop(reader);
    let output = Command::new(env!("CARGO_BIN_EXE_cyberlab-api"))
        .env("PUBLIC_URL", "http://localhost:5180")
        .env("DATABASE_URL", folder.path().join("cyberlab.db"))
        .env("PORT", port.to_string())
        .stdout(writer)
        .output()
        .unwrap();
    let errors = String::from_utf8(output.stderr).unwrap();
    assert!(errors.contains("[cyberlab] Arrêt interne à "), "{errors}");
    assert!(!errors.contains("panicked"), "{errors}");
    assert!(!errors.contains("failed printing"), "{errors}");
}
