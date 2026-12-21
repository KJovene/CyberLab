//! Types TypeScript de tout ce que l'interface échange avec le serveur et avec le module WebAssembly, tirés des types
//! Rust. Ce crate voit les deux. Compilé seulement avec la fonctionnalité `typescript`.

use std::error::Error;
use std::fs;
use std::path::Path;

use cyberlab_engine::game::{RunState, TranscriptEntry};
use cyberlab_engine::mission::Hint;
use ts_rs::{Config, TS};

use crate::dto::{
    ErrorResponse, HealthResponse, LoginRequest, MissionsResponse, SaveRunRequest,
    SavedRunResponse, SessionResponse, StoredRunResponse,
};

const HEADER: &str = "// Généré par backend/scripts/generate-types.sh : ne pas modifier.";

/// Écrit un fichier par type dans `folder`, un dossier vide, et `index.ts`.
pub fn generate(folder: &Path) -> Result<(), Box<dyn Error>> {
    // Les données passent par du JSON, dont JavaScript lit tous les nombres comme des `number`.
    let config = Config::new().with_large_int("number").with_out_dir(folder);
    // Chaque type est écrit avec ceux dont il dépend (`ExecOutput` vient de `TranscriptEntry`).
    // Module WebAssembly.
    Hint::export_all(&config)?;
    RunState::export_all(&config)?;
    TranscriptEntry::export_all(&config)?;
    // Serveur.
    ErrorResponse::export_all(&config)?;
    HealthResponse::export_all(&config)?;
    LoginRequest::export_all(&config)?;
    MissionsResponse::export_all(&config)?;
    SaveRunRequest::export_all(&config)?;
    SavedRunResponse::export_all(&config)?;
    SessionResponse::export_all(&config)?;
    StoredRunResponse::export_all(&config)?;
    finish(folder)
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
