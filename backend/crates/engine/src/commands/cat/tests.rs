use crate::testing::{Terminal, player_machine, web_server};

/// Terminal avec `o.txt`, fait d'octets de contrôle, de DEL et de caractères de 1 à 4 octets.
fn terminal() -> Terminal {
    let text = "\0\u{1}\u{1b}\u{7f}\té€🔑\u{85}\n\n\n\tx\nfin";
    let machine = player_machine().file("/home/recrue/o.txt", text);
    Terminal::on(machine, web_server())
}

#[test]
fn numerote_fusionne_les_lignes_vides_et_montre_les_fins() {
    let mut terminal = terminal();
    for (options, expected) in [
        (
            "-n",
            "     1\ta\tb\r\n     2\t\n     3\t\n     4\t\n     5\tfin",
        ),
        ("-b", "     1\ta\tb\r\n\n\n\n     2\tfin"),
        ("-s", "a\tb\r\n\nfin"),
        ("-A", "a^Ib^M$\n$\n$\n$\nfin"),
        ("-ET", "a^Ib\r$\n$\n$\n$\nfin"),
    ] {
        let line = format!("cat {options} w.txt");
        assert_eq!(terminal.print(&line), expected, "{options}");
    }
}

#[test]
fn montre_chaque_octet_invisible() {
    let mut terminal = terminal();
    let shown = "M-CM-)M-bM-^BM-,M-pM-^_M-^TM-^QM-BM-^E";
    for (options, expected) in [
        ("-v", format!("^@^A^[^?\t{shown}\n\n\n\tx\nfin")),
        ("-e", format!("^@^A^[^?\t{shown}$\n$\n$\n\tx$\nfin")),
        ("-t", format!("^@^A^[^?^I{shown}\n\n\n^Ix\nfin")),
        ("-A", format!("^@^A^[^?^I{shown}$\n$\n$\n^Ix$\nfin")),
        ("-sA", format!("^@^A^[^?^I{shown}$\n$\n^Ix$\nfin")),
        (
            "-T",
            "\0\u{1}\u{1b}\u{7f}^Ié€🔑\u{85}\n\n\n^Ix\nfin".to_owned(),
        ),
        (
            "-bsE",
            "     1\t\0\u{1}\u{1b}\u{7f}\té€🔑\u{85}$\n$\n     2\t\tx$\n     3\tfin".to_owned(),
        ),
    ] {
        let line = format!("cat {options} o.txt");
        assert_eq!(terminal.print(&line), expected, "{options}");
    }
}

#[test]
fn la_numerotation_continue_d_un_fichier_a_l_autre() {
    let expected = "     1\tBienvenue     2\tBienvenue";
    let printed = terminal().print("cat -n mission.txt mission.txt");
    assert_eq!(printed, expected);
}

#[test]
fn ne_lit_plus_rien_apres_un_mio() {
    let mut machine = player_machine();
    for i in 0..5 {
        machine = machine.file(format!("/home/recrue/{i}"), "é".repeat(256 * 1024));
    }
    let output = Terminal::on(machine, web_server()).run("cat 0 1 2 3 4");
    assert_eq!(output.stdout().chars().count(), 1024 * 1024);
    let notice = "(CyberLab) entrée limitée à 1 Mio par commande";
    assert_eq!((output.stderr(), output.exit_code()), (notice, 0));
}
