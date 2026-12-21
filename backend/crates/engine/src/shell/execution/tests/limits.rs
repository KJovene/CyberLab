use std::time::{Duration, Instant};

use super::{limit, shown, terminal};
use crate::testing::on_stack;

const EXPANSION_LIMIT: &str = "nombre de caractères produits par le développement d'une commande";

/// Exécute une ligne et vérifie qu'elle finit vite, même sans optimisation.
#[allow(clippy::disallowed_types, reason = "mesure le temps d'une ligne")]
fn quick(terminal: &mut crate::testing::Terminal, line: &str) -> crate::shell::ExecOutput {
    let start = Instant::now();
    let output = terminal.run(line);
    let elapsed = start.elapsed();
    assert!(elapsed < Duration::from_secs(3), "{line} : {elapsed:?}");
    output
}

#[test]
fn les_iterations_sont_comptees_pour_toute_la_ligne() {
    let mut terminal = terminal();
    let message = limit("nombre d'itérations de boucle", 1000);
    let output = terminal.run("for i in {1..100}; do for j in {1..100}; do :; done; done");
    assert_eq!(shown(&output), ("", message.as_str(), 1));
    assert_eq!(
        terminal.run("for i in {1..1000}; do :; done").exit_code(),
        0
    );
}

#[test]
fn une_variable_qui_double_est_bornee_et_vite() {
    let mut terminal = terminal();
    let output = quick(&mut terminal, "X=a; for i in {1..30}; do X=$X$X; done");
    assert_eq!(output.stderr(), limit(EXPANSION_LIMIT, 1024 * 1024));
    let output = quick(
        &mut terminal,
        "X=$(printf '%01000000d' 0); echo {1..100}$X > /dev/null",
    );
    assert_eq!(output.stderr(), limit(EXPANSION_LIMIT, 1024 * 1024));
    let output = quick(
        &mut terminal,
        "X=$(printf '%01000000d' 0); for i in {1..40}; do Y+=$X; done",
    );
    let message = limit(
        "nombre d'octets occupés par les variables",
        16 * 1024 * 1024,
    );
    assert_eq!(output.stderr(), message);
}

#[test]
fn motifs_et_calculs_sont_bornes_et_vite() {
    let mut terminal = terminal();
    terminal.run("Y=$(printf '%02000d' 0)");
    let output = quick(
        &mut terminal,
        "for i in {1..1000}; do : ${Y##*[z]}; done; echo jamais",
    );
    let message = limit(
        "nombre d'étapes de comparaison des motifs ${…#…} et ${…%…} d'une ligne",
        16 * 1024 * 1024,
    );
    assert_eq!(shown(&output), ("", message.as_str(), 1));
    terminal.run("A=1; B=A; for i in {1..10}; do B=$B+$B; done");
    let output = quick(
        &mut terminal,
        "for i in {1..1000}; do : $((B+B+B+B+B+B+B+B+B+B)); done",
    );
    let message = limit(
        "travail d'évaluation des expressions $((…)) d'une ligne",
        1024 * 1024,
    );
    assert_eq!(output.stderr(), message);
    let line = "n=0; for i in {1..1000}; do n=$((n + i * 2 % 7)); done; echo $n";
    let expected: u64 = (1..=1000).map(|k| k * 2 % 7).sum();
    assert_eq!(quick(&mut terminal, line).stdout(), format!("{expected}\n"));
}

#[test]
fn un_decoupage_en_tres_nombreux_mots_s_arrete_a_la_limite() {
    let mut terminal = terminal();
    terminal.run("Y='a '; for i in {1..19}; do Y=$Y$Y; done");
    let output = quick(&mut terminal, "echo $Y > /dev/null");
    assert_eq!(
        output.stderr(),
        limit("nombre de mots d'une commande", 4096)
    );
    let line =
        "IFS=$(printf '%0100000d' 1); Z=$(printf '%0500000d' 0); for i in {1..20}; do : $Z; done";
    quick(&mut terminal, line);
}

/// 64 niveaux de boucles et de substitutions tiennent dans 512 Kio de pile, sans optimisation (il en faut environ
/// 350).
#[test]
fn l_imbrication_est_bornee_avant_la_pile() {
    on_stack(512 * 1024, || {
        let mut terminal = terminal();
        let loops = |n: usize| {
            let opening = "for i in 1; do ".repeat(n);
            format!("{opening}echo fond{}", "; done".repeat(n))
        };
        let substitutions = format!("echo {}", "$(echo ".repeat(8)) + &loops(32) + &")".repeat(8);
        let output = terminal.run(&substitutions);
        assert_eq!(output.exit_code(), 0, "{}", output.stderr());
        let nested =
            format!("echo {}", "$(".repeat(8)) + &loops(32) + "; " + &loops(32) + &")".repeat(8);
        assert_eq!(terminal.run(&nested).exit_code(), 0);
        // 32 boucles, une substitution, puis 32 autres boucles : un niveau de trop.
        let inner = format!("echo $({})", loops(32));
        let opening = "for i in 1; do ".repeat(32);
        let too_deep = format!("{opening}{inner}{}", "; done".repeat(32));
        let message = limit(
            "niveau d'imbrication (scripts, bash -c, source, $(…), for, xargs, find -exec)",
            64,
        );
        assert_eq!(terminal.run(&too_deep).stderr(), message);
        let parameters = format!("echo {}x{}", "${X:-".repeat(60), "}".repeat(60));
        assert_eq!(terminal.print(&parameters), "x\n");
    });
}
