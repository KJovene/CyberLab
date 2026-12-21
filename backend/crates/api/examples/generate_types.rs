//! Écrit les types TypeScript dans le dossier donné. Lancé par `scripts/generate-types.sh`.

use std::error::Error;
use std::path::Path;

fn main() -> Result<(), Box<dyn Error>> {
    let folder = std::env::args()
        .nth(1)
        .ok_or("dossier de sortie manquant")?;
    cyberlab_api::typescript::generate(Path::new(&folder))
}
