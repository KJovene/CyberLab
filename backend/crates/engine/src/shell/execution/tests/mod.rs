//! Tests portés de `executor.test.ts`, `expand.test.ts`, `builtins.test.ts` et `script.test.ts`, et ceux des limites.

mod commands;
mod expansion;
mod limits;
mod line_work;
mod lists;
mod redirections;
mod script_reading;
mod scripts;

use crate::shell::ExecOutput;
use crate::testing::{Terminal, player_machine, web_server};

/// Terminal du joueur avec un dossier `notes`, des journaux dans `logs` et un fichier vide.
fn terminal() -> Terminal {
    let machine = player_machine()
        .file("/home/recrue/notes/todo.txt", "scanner\nvisiter\n")
        .file("/home/recrue/logs/a.log", "1\n2\n")
        .file("/home/recrue/logs/b.log", "3\n")
        .file("/home/recrue/logs/c.txt", "x\n")
        .file("/home/recrue/logs/.cache.log", "caché\n")
        .file("/home/recrue/t/a-b/x", "")
        .file("/home/recrue/t/a/x", "")
        .file("/etc/passwd.d/vide", "");
    Terminal::on(machine, web_server())
}

/// Sortie, erreurs et code.
fn shown(output: &ExecOutput) -> (&str, &str, u8) {
    (output.stdout(), output.stderr(), output.exit_code())
}

fn limit(what: &str, maximum: u64) -> String {
    format!("bash: (CyberLab) {what} limité à {maximum}")
}
