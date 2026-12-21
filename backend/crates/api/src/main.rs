use std::process::ExitCode;

use cyberlab_api::config::Config;
use cyberlab_api::{composition, panics};
use tokio::runtime::Runtime;
use tokio::signal::unix::{SignalKind, signal};

fn main() -> ExitCode {
    panics::hide_messages();
    let result = Runtime::new().map_err(Into::into).and_then(|runtime| {
        let result = runtime.block_on(run());
        // Un calcul encore en cours ne retient pas l'arrêt.
        runtime.shutdown_background();
        result
    });
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("[cyberlab] Démarrage refusé : {error}");
            ExitCode::FAILURE
        }
    }
}

async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let config = Config::from_env()?;
    // Installé avant d'accepter des connexions : une demande d'arrêt n'est jamais manquée.
    let stop = stop_requested()?;
    composition::serve(&config, stop).await
}

/// Se termine à la première demande d'arrêt : `docker stop` (SIGTERM) ou Ctrl+C (SIGINT).
fn stop_requested() -> std::io::Result<impl Future<Output = ()> + Send + 'static> {
    let mut terminate = signal(SignalKind::terminate())?;
    let mut interrupt = signal(SignalKind::interrupt())?;
    Ok(async move {
        tokio::select! {
            _ = terminate.recv() => {}
            _ = interrupt.recv() => {}
        }
    })
}
