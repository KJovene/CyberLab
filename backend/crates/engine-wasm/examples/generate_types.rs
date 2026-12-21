//! Écrit dans un dossier les types TypeScript des données que l'interface reçoit, tirés des types Rust.
//! Lancé par `scripts/generate-types.sh`.

use std::error::Error;
use std::fs;
use std::path::Path;

use cyberlab_engine::game::{RunState, SavedAction, TranscriptEntry};
use cyberlab_engine::mission::Hint;
use cyberlab_missions::catalogue::MissionCard;
use ts_rs::{Config, TS};

const HEADER: &str = "// Généré par backend/scripts/generate-types.sh : ne pas modifier.";

fn main() -> Result<(), Box<dyn Error>> {
    let folder = std::env::args()
        .nth(1)
        .ok_or("dossier de sortie manquant")?;
    // Les données passent par du JSON, dont JavaScript lit tous les nombres comme des `number`.
    let config = Config::new().with_large_int("number").with_out_dir(&folder);
    // Avec les types dont ils dépendent (`ExecOutput` vient de `TranscriptEntry`).
    Hint::export_all(&config)?;
    MissionCard::export_all(&config)?;
    RunState::export_all(&config)?;
    SavedAction::export_all(&config)?;
    TranscriptEntry::export_all(&config)?;
    finish(Path::new(&folder))
}

/// Remplace l'en-tête de `ts-rs` et ajoute `index.ts`.
fn finish(folder: &Path) -> Result<(), Box<dyn Error>> {
    let mut exports = Vec::new();
    for entry in fs::read_dir(folder)? {
        let path = entry?.path();
        let text = fs::read_to_string(&path)?;
        let (_, types) = text.split_once('\n').ok_or("fichier généré vide")?;
        fs::write(&path, format!("{HEADER}\n{types}"))?;
        let name = path.file_stem().ok_or("fichier sans nom")?;
        exports.push(format!(
            "export type * from \"./{}\";\n",
            name.to_string_lossy()
        ));
    }
    exports.sort();
    let index = format!("{HEADER}\n{}", exports.concat());
    fs::write(folder.join("index.ts"), index)?;
    Ok(())
}
