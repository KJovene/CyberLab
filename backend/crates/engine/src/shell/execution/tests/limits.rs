use std::time::{Duration, Instant};

use super::{limit, shown, terminal};
use crate::shell::expansion::scans;
use crate::testing::{
    NO_PASSWORD, START_MS, Terminal, administered_by_player, on_stack, shared_machine, web_server,
};
use crate::vfs::{Author, Credentials, WriteMode};

const EXPANSION_LIMIT: &str = "nombre de caractères produits par le développement d'une commande";

/// Exécute une ligne et vérifie qu'elle finit vite, même sans optimisation.
#[allow(clippy::disallowed_types, reason = "mesure le temps d'une ligne")]
fn quick(terminal: &mut Terminal, line: &str) -> crate::shell::ExecOutput {
    let start = Instant::now();
    let output = terminal.run(line);
    let elapsed = start.elapsed();
    assert!(elapsed < Duration::from_secs(3), "{line} : {elapsed:?}");
    output
}

/// Un texte protégé ou déjà développé n'est jamais parcouru caractère par caractère : ni pour chercher un joker, ni
/// pour mesurer sa longueur.
#[test]
fn un_long_texte_protege_n_est_pas_parcouru_caractere_par_caractere() {
    let mut terminal = terminal();
    terminal.run("X=$(printf '%01000000d' 0); P=\"$X\"'*'");
    let before = scans::total();
    let line = "for i in 1 2 3; do echo \"$X\"; echo \"${X}a\"; echo '*'\"$X\"; Y=$X; Y+=b; done > /dev/null";
    let output = terminal.run(line);
    assert_eq!((output.stderr(), output.exit_code()), ("", 0));
    assert_eq!(scans::total() - before, 0);
    // Un joker non protégé, lui, se compare : seul son motif est parcouru.
    assert_eq!(terminal.print("echo mission.tx?"), "mission.txt\n");
    assert!(scans::total() - before < 100);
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

/// Chaque maillon d'un tube garde ses variables tant que ce qu'il contient s'exécute.
#[test]
fn les_variables_des_sous_shells_imbriques_partagent_une_seule_place() {
    let mut terminal = terminal();
    terminal.run("Y=$(printf '%01000000d' 0)");
    let nested = |levels: usize| {
        let opening = "for i in 1; do X=$Y$i; ".repeat(levels);
        format!("{opening}echo fond{}", "; done | cat".repeat(levels))
    };
    assert_eq!(terminal.print(&nested(12)), "fond\n");
    let message = limit(
        "nombre d'octets occupés par les variables",
        16 * 1024 * 1024,
    );
    assert_eq!(terminal.run(&nested(20)).stderr(), message);
    // L'une après l'autre, les mêmes copies tiennent.
    assert_eq!(terminal.print(&nested(12)), "fond\n");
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

/// Pile du fil de ce test. Celle du module WebAssembly est de 1 Mio, celle du fil où le serveur rejoue une partie de
/// 2 Mio. Sans optimisation, le cas le plus lourd en demande de 416 à 448 Kio. Optimisé, il en demande de 128 à 160 : le
/// test s'y fait avec 256 Kio, le quart de la pile du module WebAssembly.
const TEST_STACK: usize = if cfg!(debug_assertions) {
    1024 * 1024
} else {
    256 * 1024
};

/// Un script qui se relance, par toutes les formes qui lancent un script, s'arrête à la limite et non à la fin de la pile.
#[test]
fn les_scripts_imbriques_sont_bornes_avant_la_pile() {
    on_stack(TEST_STACK, || {
        let mut terminal = terminal();
        let too_many_scripts =
            "niveau d'imbrication des scripts (bash, ./script, source) limité à 8";
        // Avant de se relancer, chaque niveau exécute le `test` le plus imbriqué.
        let heavy = format!("[ {}a{} ]", "\\( ".repeat(64), " \\)".repeat(64));
        for relaunch in [
            "bash a.sh",
            "./a.sh",
            "source a.sh",
            ". ./a.sh x",
            "bash < a.sh",
            "cat a.sh | bash",
            "echo $(bash a.sh)",
            "for i in 1; do echo $(source a.sh x); done",
            "for i in 1; do ./a.sh | cat; done",
        ] {
            write_script(&mut terminal, &format!("{heavy}\n{relaunch}\n"));
            for line in ["bash a.sh", "source a.sh"] {
                let output = terminal.run(line);
                let shown = [output.stdout(), output.stderr()].concat();
                assert!(shown.contains(too_many_scripts), "{relaunch} : {shown}");
                assert_eq!(output.exit_code(), 1, "{relaunch}");
            }
        }
        terminal.run("export X='bash -c \"$X\"'");
        let output = terminal.run("bash -c \"$X\"");
        assert!(
            output.stderr().contains(too_many_scripts),
            "{}",
            output.stderr()
        );
    });
}

/// Scripts, boucles et substitutions partagent les mêmes 64 niveaux : le mélange le plus profond tient dans la pile.
#[test]
fn les_niveaux_des_scripts_s_ajoutent_a_ceux_des_boucles_et_des_substitutions() {
    on_stack(TEST_STACK, || {
        let mut terminal = terminal();
        let heavy = format!("[ {}a{} ]", "\\( ".repeat(64), " \\)".repeat(64));
        // Avec le sien, un script qui se relance sous 7 niveaux en compte 8 : huit scripts font les 64.
        let relaunch = |depth: usize, leaf: &str| {
            let opening = "for i in 1; do ".repeat(depth);
            format!("{opening}{leaf}{}", "; done".repeat(depth))
        };
        for (relaunch, message) in [
            (
                relaunch(7, "source a.sh"),
                "des scripts (bash, ./script, source) limité à 8",
            ),
            (
                relaunch(6, "echo $(source a.sh)"),
                "des scripts (bash, ./script, source) limité à 8",
            ),
            (relaunch(8, "source a.sh"), "xargs, find -exec) limité à 64"),
        ] {
            write_script(&mut terminal, &format!("{heavy}\n{relaunch}\n"));
            let output = terminal.run("source a.sh");
            assert!(
                output.stderr().ends_with(message),
                "{relaunch} : {}",
                output.stderr()
            );
            assert_eq!(output.exit_code(), 1);
        }
    });
}

/// Chaque `sudo` compte un niveau, comme une boucle : 64 en tout, et l'expression la plus imbriquée au fond.
#[test]
fn les_sudo_imbriques_sont_bornes_avant_la_pile() {
    on_stack(TEST_STACK, || {
        let mut terminal = Terminal::on(administered_by_player(), web_server());
        let levels = |loops: usize, sudos: usize| {
            let (opening, closing) = ("for i in 1; do ".repeat(loops), "; done".repeat(loops));
            let heavy = format!("test {}a{}", "\\( ".repeat(64), " \\)".repeat(64));
            format!("{opening}{}{heavy}{closing}", "sudo ".repeat(sudos))
        };
        let message = limit(
            "niveau d'imbrication (scripts, bash -c, source, $(…), for, xargs, find -exec)",
            64,
        );
        for (loops, sudos) in [(0, 64), (32, 32), (16, 48)] {
            let output = terminal.run(&levels(loops, sudos));
            assert_eq!(shown(&output), ("", "", 0), "{loops} {sudos}");
            let output = terminal.run(&levels(loops, sudos + 1));
            assert_eq!(shown(&output), ("", message.as_str(), 1), "{loops} {sudos}");
        }
    });
}

/// Un long argument ou de nombreux mots, que ces commandes lisent ou répètent dans leurs messages, coûtent du travail.
#[test]
fn les_longs_arguments_repetes_sont_bornes_et_vite() {
    let mut terminal = Terminal::on(administered_by_player(), web_server());
    terminal.run("N=$(printf '%0900000d' 0)");
    terminal.run("W=w; for i in {1..19}; do W=$W$W; done");
    terminal.run("S=$(printf 'RTMAX-1 %.0s' {1..1000}); S=\"$S $S $S $S\"");
    let message = "bash: (CyberLab) arrêt : plus de 100000 fichiers parcourus ou commandes lancées sur cette ligne.";
    for command in [
        "sudo x \"$N\"",
        "sudo -u \"$N\" id",
        "kill \"$N\"",
        "kill -s \"$N\" 1",
        "kill -l $S",
        "ps -p \"$N\"",
        "ps \"$W\"",
        "ps \"-$W\"",
        "su \"-$N\"",
        "su \"$N\" x",
        ": $(exit \"$N\")",
    ] {
        let line = format!("for i in {{1..1000}}; do {command}; done 2> /dev/null");
        let output = quick(&mut terminal, &line);
        assert_eq!(output.stderr(), message, "{command}");
    }
}

/// Cent règles non simulées d'un fichier au long chemin : `sudo` cite ce chemin cent fois.
#[test]
fn les_messages_de_sudo_repetes_sont_bornes_et_vite() {
    let include = format!("@include /etc/{}x\n{NO_PASSWORD}", "/".repeat(3_900));
    let machine = shared_machine().file("/etc/sudoers", include);
    let machine = machine.file("/etc/x", "Z = B\n".repeat(98));
    let mut terminal = Terminal::on(machine, web_server());
    let one = terminal.run("sudo id");
    assert!(one.stderr().len() > 300_000, "{}", one.stderr().len());
    let output = quick(
        &mut terminal,
        "for i in {1..1000}; do sudo id; done 2> /dev/null",
    );
    let message = "bash: (CyberLab) arrêt : plus de 100000 fichiers parcourus ou commandes lancées sur cette ligne.";
    assert_eq!(output.stderr(), message);
}

/// De longs noms, de nombreux groupes ou de longues listes ne sont lus qu'une fois, même par 10 000 commandes.
#[test]
fn les_comptes_et_les_regles_sont_lus_une_seule_fois_et_vite() {
    let lines = |count: usize, length: usize, rest: &str| -> String {
        let line = |i| format!("{i:a>length$}:x:{}:{rest}\n", 5_000 + i);
        (0..count).map(line).collect()
    };
    let rule = |before: &str, item: &str, count: usize| {
        format!("{NO_PASSWORD}{before}{}\n", item.repeat(count))
    };
    let own = NO_PASSWORD.to_owned();
    for (sudoers, groups, command) in [
        (own.clone(), lines(160, 1_000, ""), "sudo x"),
        (own.clone(), lines(2_260, 100, ""), "sudo x"),
        (own.clone(), lines(6_000, 6, ""), "sudo x"),
        (own.clone(), lines(50, 6, "root"), "sudo id"),
        (own, format!("g:x:1:{}\n", "a,".repeat(45_000)), "sudo id"),
        (rule("admin b=/", ",a", 45_000), String::new(), "sudo x"),
        (rule("Defaults a", ",a", 45_000), String::new(), "sudo x"),
        (rule("%a,admin b=(", "a,", 45_000), String::new(), "sudo x"),
    ] {
        let machine = shared_machine().file("/etc/sudoers", sudoers);
        let machine = machine.file("/etc/group", groups);
        let mut terminal = Terminal::on(machine, web_server());
        terminal.run(command);
        let line = format!("for i in {{1..1000}}; do {command}; done > /dev/null 2>&1; echo $i");
        assert_eq!(shown(&quick(&mut terminal, &line)), ("1000\n", "", 0));
    }
}

/// Écrit `a.sh`, exécutable, dans le dossier du joueur.
fn write_script(terminal: &mut Terminal, text: &str) {
    let root = Credentials::root();
    let author = Author::new(&root, START_MS);
    let files = terminal.files_mut();
    let path = "/home/recrue/a.sh";
    files
        .write(path, text, WriteMode::Replace, 0o755, &author)
        .unwrap();
    files.set_mode(path, 0o755, &author).unwrap();
}

/// 64 niveaux de boucles et de substitutions, et au fond une expression de `test` de 64 parenthèses, tiennent dans la
/// pile ; un niveau de plus donne le message de la limite.
#[test]
fn l_imbrication_est_bornee_avant_la_pile() {
    on_stack(TEST_STACK, || {
        let mut terminal = terminal();
        let loops = |n: usize, leaf: &str| {
            let opening = "for i in 1; do ".repeat(n);
            format!("{opening}{leaf}{}", "; done".repeat(n))
        };
        let substitutions =
            format!("echo {}", "$(echo ".repeat(8)) + &loops(32, "echo fond") + &")".repeat(8);
        let output = terminal.run(&substitutions);
        assert_eq!(output.exit_code(), 0, "{}", output.stderr());
        // 31 boucles, une substitution, 31 boucles : 63 niveaux, et au fond le `test` le plus imbriqué.
        let heavy_leaf = format!("[ {}a{} ]", "\\( ".repeat(64), " \\)".repeat(64));
        let inner = format!("echo $({})", loops(31, &heavy_leaf));
        let heaviest = loops(31, &inner);
        let output = terminal.run(&heaviest);
        assert_eq!((output.stderr(), output.exit_code()), ("", 0));
        // 32 boucles, une substitution, puis 32 autres boucles : un niveau de trop.
        let inner = format!("echo $({})", loops(32, "echo fond"));
        let too_deep = loops(32, &inner);
        let message = limit(
            "niveau d'imbrication (scripts, bash -c, source, $(…), for, xargs, find -exec)",
            64,
        );
        assert_eq!(terminal.run(&too_deep).stderr(), message);
        let parameters = format!("echo {}x{}", "${X:-".repeat(60), "}".repeat(60));
        assert_eq!(terminal.print(&parameters), "x\n");
    });
}
