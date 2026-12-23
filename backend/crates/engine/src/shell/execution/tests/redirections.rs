use super::{shown, terminal};
use crate::events::GameEvent;
use crate::testing::Terminal;

fn file_event(kind: fn(String, String) -> GameEvent, path: &str) -> GameEvent {
    kind("10.10.0.2".into(), path.into())
}

fn created(host: String, path: String) -> GameEvent {
    GameEvent::FileCreated { host, path }
}

fn modified(host: String, path: String) -> GameEvent {
    GameEvent::FileModified { host, path }
}

#[test]
fn ecrire_ajouter_et_lire_un_fichier() {
    let mut terminal = terminal();
    assert_eq!(terminal.print("echo x >> f; echo y >> f; cat f"), "x\ny\n");
    assert_eq!(terminal.print("cat < f"), "x\ny\n");
    assert_eq!(terminal.print("echo z > f; cat f"), "z\n");
    assert_eq!(terminal.print("echo a > /dev/null; echo b"), "b\n");
    assert_eq!(shown(&terminal.run("cat < /dev/null")), ("", "", 0));
}

#[test]
fn une_ouverture_donne_un_seul_evenement() {
    let mut terminal = terminal();
    terminal.run("echo a > g; echo b >> g; : >> g; echo c > g");
    let path = "/home/recrue/g";
    let events: Vec<&GameEvent> = terminal
        .events()
        .iter()
        .filter(|event| !matches!(event, GameEvent::CommandRun { .. }))
        .collect();
    let expected = [
        file_event(created, path),
        file_event(modified, path),
        file_event(modified, path),
    ];
    // Deux événements identiques de suite n'en font qu'un.
    assert_eq!(events, [&expected[0], &expected[1]]);
}

#[test]
fn l_ordre_des_redirections_compte() {
    let mut terminal = terminal();
    let error = "cat: absent: No such file or directory\n";
    assert_eq!(shown(&terminal.run("cat absent > f 2>&1")), ("", "", 1));
    assert_eq!(terminal.print("cat f"), error);
    assert_eq!(shown(&terminal.run("cat absent 2>&1 > f")), (error, "", 1));
    assert_eq!(terminal.print("cat f"), "");
    terminal.run("cat mission.txt absent &> g");
    assert_eq!(terminal.print("cat g"), format!("Bienvenue{error}"));
    assert_eq!(shown(&terminal.run("echo erreur >&2")), ("", "erreur", 0));
    terminal.run("cat mission.txt absent >& h");
    assert_eq!(terminal.print("cat h"), format!("Bienvenue{error}"));
}

#[test]
fn une_redirection_impossible_empeche_la_commande() {
    let mut terminal = terminal();
    for (line, message) in [
        ("cat < absent", "bash: absent: No such file or directory"),
        ("echo a > nope/x", "bash: nope/x: No such file or directory"),
        (
            "echo a > mission.txt/x",
            "bash: mission.txt/x: Not a directory",
        ),
        ("whoami > notes", "bash: notes: Is a directory"),
        ("echo a > x/", "bash: x/: Is a directory"),
        (
            "echo a > mission.txt/",
            "bash: mission.txt/: Not a directory",
        ),
        ("echo a 2>&x", "bash: x: ambiguous redirect"),
        ("echo a > $NOPE", "bash: $NOPE: ambiguous redirect"),
        ("echo a > \"\"", "bash: : No such file or directory"),
        (
            "echo a >&3",
            "(CyberLab) la redirection « >&3 » n'est pas simulée.",
        ),
        (
            "echo a > /dev/stdin",
            "(CyberLab) la redirection vers /dev/stdin n'est pas simulée.",
        ),
    ] {
        assert_eq!(terminal.fail(line), (message.to_owned(), 1), "{line}");
    }
    let whoami = GameEvent::CommandRun {
        name: "whoami".into(),
    };
    assert!(!terminal.events().contains(&whoami));
    assert_eq!(terminal.print("echo a > nope/x; echo suite"), "suite\n");
}

#[test]
fn le_message_d_une_redirection_va_ou_vont_deja_les_erreurs() {
    let mut terminal = terminal();
    assert_eq!(
        shown(&terminal.run("cat 2>/dev/null < absent")),
        ("", "", 1)
    );
    terminal.run("cat 2>err < absent");
    let message = "bash: absent: No such file or directory";
    assert_eq!(terminal.print("cat err"), format!("{message}\n"));
    assert_eq!(terminal.run("cat < absent 2>/dev/null").stderr(), message);
}

#[test]
fn les_peripheriques_de_dev_designent_les_sorties() {
    let mut terminal = terminal();
    assert_eq!(shown(&terminal.run("echo a > /dev/stderr")), ("", "a", 0));
    assert_eq!(shown(&terminal.run("echo a > /dev/fd/2")), ("", "a", 0));
    assert_eq!(
        shown(&terminal.run("echo a 2>/dev/null >/dev/stderr")),
        ("", "", 0)
    );
    assert_eq!(terminal.print("echo a >> /dev/stdout"), "a\n");
    assert_eq!(
        terminal.print("cat absent 2>/dev/stdout | cat -n"),
        "     1\tcat: absent: No such file or directory\n"
    );
    assert_eq!(terminal.print("echo a > f | cat; cat f"), "a\n");
}

#[test]
fn une_ecriture_impossible_va_vers_la_destination_des_erreurs() {
    let mut terminal = terminal();
    terminal.run("X=$(printf '%0262144d' 0)");
    let output = terminal.run("echo $X > f");
    let error = "bash: echo: write error: No space left on device";
    assert_eq!(shown(&output), ("", error, 1));
    assert_eq!(shown(&terminal.run("echo $X > f 2>/dev/null")), ("", "", 1));
}

#[test]
fn le_masque_retire_des_droits_aux_fichiers_crees() {
    let mut terminal = terminal();
    terminal.run("umask 077; echo a > secret; umask 022");
    assert_eq!(terminal.run("test -r secret -a ! -x secret").exit_code(), 0);
    let info = terminal
        .files()
        .stat("/home/recrue/secret", &crate::vfs::Credentials::root());
    assert_eq!(info.unwrap().permissions().mode(), 0o600);
}

/// Composants de chemin parcourus par une ligne.
fn steps(terminal: &mut Terminal, line: &str) -> u64 {
    let before = terminal.files().steps();
    terminal.run(line);
    terminal.files().steps() - before
}

/// La référence regarde un fichier après l'avoir lu : son chemin compte deux fois dans le travail de la ligne.
#[test]
fn un_fichier_lu_par_une_redirection_compte_deux_fois_son_chemin() {
    let mut terminal = terminal();
    // `/home/recrue/notes/todo.txt` : quatre composants.
    for (line, expected) in [
        (": < notes/todo.txt", 8),
        (": < notes/todo.txt < mission.txt", 14),
        (": < /dev/null", 0),
        (": < /dev/stdin", 0),
        // Le chemin d'un fichier refusé n'est parcouru qu'une fois.
        (": < notes/absent", 4),
        (": < notes", 3),
    ] {
        assert_eq!(steps(&mut terminal, line), expected, "{line}");
    }
}

/// La référence refuse un nom trop long avant de parcourir le dossier où créer le fichier : seul le regard d'avant
/// l'ouverture, qui s'arrête au nom, compte.
#[test]
fn le_dossier_d_un_nom_trop_long_a_creer_ne_compte_pas() {
    let mut terminal = terminal();
    let name = "x".repeat(256);
    for (line, expected) in [
        (format!(": > {name}"), 3),
        (format!(": >> notes/{name}"), 4),
        (format!(": < {name}"), 3),
        (format!(": > absent/{name}"), 3),
    ] {
        assert_eq!(steps(&mut terminal, &line), expected, "{line}");
    }
}

/// `test` regarde toujours ce que le chemin désigne ; `-L` regarde ensuite le lien lui-même.
#[test]
fn chercher_un_lien_parcourt_deux_fois_son_chemin() {
    let mut terminal = terminal();
    for (line, expected) in [
        ("test -f mission.txt", 3),
        ("test -L mission.txt", 6),
        ("test -h /absent", 2),
        ("test -L ''", 0),
    ] {
        assert_eq!(steps(&mut terminal, line), expected, "{line}");
    }
}
