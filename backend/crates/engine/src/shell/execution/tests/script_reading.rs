//! Ce que coûte la lecture des scripts : longueur de leur texte, et travail partagé par toute la ligne tapée.

use std::time::{Duration, Instant};

use super::{limit, shown};
use crate::shell::ExecOutput;
use crate::testing::{START_MS, Terminal, player_machine, web_server};
use crate::vfs::{Author, Credentials, WriteMode};

const TOO_LONG: &str = "(CyberLab) script trop long (100000 caractères au plus)";
const MAX_LENGTH: usize = 100_000;

fn reading_limit() -> String {
    limit(
        "travail de lecture des scripts d'une ligne",
        4 * 1024 * 1024,
    )
}

/// Exécute une ligne et vérifie qu'elle finit vite : moins de 3 secondes, une fois optimisée.
#[allow(clippy::disallowed_types, reason = "mesure le temps d'une ligne")]
fn quick(terminal: &mut Terminal, line: &str) -> ExecOutput {
    let start = Instant::now();
    let output = terminal.run(line);
    let elapsed = start.elapsed();
    let allowed = if cfg!(debug_assertions) { 30 } else { 3 };
    assert!(
        elapsed < Duration::from_secs(allowed),
        "{line} : {elapsed:?}"
    );
    output
}

/// Terminal où `M` vaut 983 040 caractères : une commande très courte par ligne.
fn with_long_text() -> Terminal {
    let mut terminal = Terminal::on(player_machine(), web_server());
    terminal.run("A=$'\\n:'; for i in {1..15}; do A=$A$A; done; M=$A$A$A$A$A$A$A$A$A$A$A$A$A$A$A");
    terminal
}

/// Terminal avec un script `f.sh`.
fn with_script(text: &str) -> Terminal {
    let mut terminal = Terminal::on(player_machine(), web_server());
    write(&mut terminal, "f.sh", text);
    terminal
}

fn write(terminal: &mut Terminal, name: &str, text: &str) {
    let root = Credentials::root();
    let author = Author::new(&root, START_MS);
    let path = format!("/home/recrue/{name}");
    let files = terminal.files_mut();
    files
        .write(&path, text, WriteMode::Replace, 0o644, &author)
        .unwrap();
}

/// `opening`, autant de `unit` que la longueur permise en laisse, puis `closing`.
fn dense(opening: &str, unit: &str, closing: &str) -> String {
    let count = (MAX_LENGTH - opening.len() - closing.len()) / unit.len();
    format!("{opening}{}{closing}", unit.repeat(count))
}

#[test]
fn un_texte_donne_par_c_ou_par_l_entree_a_la_longueur_d_un_fichier() {
    let mut terminal = with_script("");
    terminal.run("Z=$(printf '%099999d' 0)");
    for (line, source) in [
        ("bash -c \"#$Z\"", ""),
        ("echo -n \"#$Z\" | bash", ""),
        ("bash -c \"#a$Z\"", "bash: -c"),
        ("sh -c \"#é$Z\" nom 1", "sh: -c"),
        ("echo -n \"#a$Z\" | bash", "bash: entrée standard"),
        ("echo -n \"#a$Z\" | sh - 1", "sh: entrée standard"),
    ] {
        let output = terminal.run(line);
        if source.is_empty() {
            // Une ligne d'au plus 4 096 caractères : le texte est lu.
            assert!(output.stderr().contains("ligne limitée à 4096"), "{line}");
        } else {
            let message = format!("{source}: {TOO_LONG}");
            assert_eq!(shown(&output), ("", message.as_str(), 126), "{line}");
        }
    }
    // Le message vient du nouveau bash, pas du script qui le lance.
    terminal.run("export Z");
    write(&mut terminal, "f.sh", "\nbash -c \"#a$Z\"\necho suite\n");
    let message = format!("bash: -c: {TOO_LONG}");
    let output = terminal.run("bash f.sh");
    assert_eq!(shown(&output), ("suite\n", message.as_str(), 0));
}

#[test]
fn des_bash_c_imbriques_ou_repetes_finissent_vite() {
    let mut terminal = with_long_text();
    let too_long = format!("bash: -c: {TOO_LONG}");
    terminal.run("export X='bash -c \"$X\"'\"$M\"");
    let output = quick(&mut terminal, "bash -c \"$X\"");
    assert_eq!(shown(&output), ("", too_long.as_str(), 126));
    let output = quick(
        &mut terminal,
        "for i in {1..1000}; do bash -c \")$M\"; done",
    );
    assert_eq!(
        output
            .stderr()
            .lines()
            .filter(|line| *line == too_long)
            .count(),
        1000
    );
    let output = quick(
        &mut terminal,
        "for i in {1..5}; do echo \")$M\" | bash; done",
    );
    assert_eq!(output.stderr().lines().count(), 5);
    // À la longueur permise : huit niveaux, chacun arrêté à sa première ligne.
    terminal.run("export X='bash -c \"$X\"'\"$A\"");
    let output = quick(&mut terminal, "bash -c \"$X\"");
    let message = limit(
        "niveau d'imbrication des scripts (bash, ./script, source)",
        8,
    );
    assert_eq!(output.stderr(), message);
}

/// Une erreur à la première ligne ne fait pas lire la suite.
#[test]
fn un_script_arrete_a_sa_premiere_ligne_ne_coute_presque_rien() {
    let mut terminal = with_script(&dense(")\n", ":\n", ""));
    terminal.run("X=$(cat f.sh)");
    for line in [
        "for i in {1..1000}; do bash -c \"$X\"; done",
        "for i in {1..1000}; do echo \"$X\" | bash; done",
    ] {
        let output = quick(&mut terminal, line);
        assert_eq!(output.stderr().lines().count(), 2000, "{line}");
        assert_eq!(output.exit_code(), 2, "{line}");
    }
}

/// Textes denses qui n'exécutent aucune commande : seule leur lecture est bornée.
#[test]
fn la_lecture_repetee_d_un_script_dense_s_arrete_a_sa_limite() {
    for text in [
        dense("for i in; do\n", ":\n", "done\n"),
        dense(&format!(": \"{}", "$a".repeat(2_000)), "\n$a", ""),
    ] {
        let mut terminal = with_script(&text);
        terminal.run("X=$(cat f.sh)");
        let line = "for i in {1..1000}; do bash f.sh; bash -c \"$X\"; done 2> /dev/null";
        let output = quick(&mut terminal, line);
        assert_eq!(output.stderr(), reading_limit(), "{:?}", &text[..20]);
        assert_eq!(output.exit_code(), 1);
    }
}

/// Mesurer la longueur d'un texte le parcourt : refusé, il compte aussi, d'où qu'il vienne, et accepté de même s'il a
/// beaucoup d'octets.
#[test]
fn les_longs_textes_repetes_s_arretent_a_la_limite_de_lecture() {
    let mut terminal = with_long_text();
    terminal.run("export M; E=é; for i in {1..15}; do E=$E$E; done");
    terminal.run("export E=$E$E$E$E$E$E$E$E$E$E$E$E$E$E$E F=$E$E$E");
    write(&mut terminal, "gros", &dense("", ":\n", "").repeat(2));
    write(
        &mut terminal,
        "binaire",
        &format!("{}\0", "a".repeat(250_000)),
    );
    // Unités de chaque texte : au plus 100 000 caractères, d'un ou deux octets, par 64 octets.
    let commands = [
        ("bash -c \")$M\"", 1_563),
        ("bash -c \"$E\"", 3_125),
        ("bash -c \"$F\"", 3_072),
        ("echo \"$M\" | bash", 1_563),
        ("bash gros", 1_563),
        ("bash binaire", 3_907),
    ];
    let body: String = commands.map(|(command, _)| format!("{command}\n")).concat();
    write(
        &mut terminal,
        "f.sh",
        &format!("for i in {{1..1000}}; do\n{body}done\n"),
    );
    let output = quick(&mut terminal, "bash f.sh 2> erreurs");
    assert!(
        output.stderr().ends_with(&reading_limit()[6..]),
        "{}",
        output.stderr()
    );
    // Un seul texte oublié ajouterait plus de 10 % de tours. Lire `f.sh` et développer ses mots coûte aussi un peu.
    let turns = 4_194_304 / commands.iter().map(|(_, units)| units).sum::<usize>();
    let shown = terminal.print("cat erreurs").lines().count() / commands.len();
    assert!(
        (turns * 95 / 100..=turns).contains(&shown),
        "{shown} tours au lieu de {turns}"
    );
}

/// Le texte d'un `$(…)` est analysé à chaque fois qu'il est exécuté.
#[test]
fn les_substitutions_d_un_script_comptent_aussi() {
    let body = dense("$(for j in; do\n", ":\n", "done)").replacen(":\n", "", 100);
    let mut terminal = with_script(&format!("for i in {{1..1000}}; do : {body}; done\n"));
    let output = quick(&mut terminal, "bash f.sh");
    assert!(
        output.stderr().ends_with(&reading_limit()[6..]),
        "{}",
        output.stderr()
    );
}

/// Les mots d'une boucle sont relus à chaque tour.
#[test]
fn les_mots_denses_d_une_boucle_comptent_a_chaque_tour() {
    let lines = "$a$a\n".repeat(19_000);
    let words = format!(": {}\n", "a ".repeat(2_000)).repeat(20);
    for body in [
        format!("X=\"{lines}\""),
        format!(": ${{X:-{lines}}}"),
        words,
    ] {
        let mut terminal =
            with_script(&format!("for i in {{1..1000}}; do {body}; done\n").replace("\n;", "\n"));
        let output = quick(&mut terminal, "bash f.sh");
        assert!(
            output.stderr().ends_with(&reading_limit()[6..]),
            "{}",
            output.stderr()
        );
    }
}

/// Un script ordinaire atteint toujours les limites de la référence avant celle de la lecture.
#[test]
fn un_script_ordinaire_ne_connait_pas_la_limite_de_lecture() {
    let line =
        "# Vérifie un hôte de la salle.\necho \"$h : ${1:-rien}\" >> /dev/null && true # note\n\n";
    let commands = limit("nombre de commandes exécutées par les scripts", 10_000);
    for text in [line.repeat(10), line.repeat(1_000)] {
        let mut terminal = with_script(&text);
        let output = quick(&mut terminal, "for i in {1..1000}; do bash f.sh; done");
        assert!(
            output.stderr().ends_with(&commands[6..]),
            "{}",
            output.stderr()
        );
    }
}
