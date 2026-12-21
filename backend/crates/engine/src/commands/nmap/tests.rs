use crate::testing::{Terminal, player_machine, web_server};

#[test]
fn une_machine_eteinte_n_est_scannee_qu_avec_pn() {
    let mut terminal = Terminal::on(player_machine(), web_server().powered_off());
    let silent = terminal.print("nmap 10.10.0.10");
    assert!(silent.contains("Note: Host seems down."));
    let forced = terminal.print("nmap -Pn 10.10.0.10");
    let heading = "All 1000 scanned ports on web01.test.local (10.10.0.10) are in ignored states.";
    assert!(forced.contains(heading));
    assert!(forced.contains("Not shown: 1000 filtered tcp ports (no-response)"));
    assert!(!terminal.print("nmap -sn 10.10.0.0/24").contains("web01"));
}

#[test]
fn les_versions_sont_dans_une_colonne_a_part() {
    let report = Terminal::new().print("nmap -sV -p 22,80,8080 10.10.0.10");
    let table = "\
PORT     STATE  SERVICE    VERSION
22/tcp   open   ssh        OpenSSH 8.9p1
80/tcp   open   http       nginx 1.18.0
8080/tcp closed http-proxy
Service Info: OS: Linux; CPE: cpe:/o:linux:linux_kernel
";
    assert!(report.contains(table), "{report}");
}

/// 0,125 s : `toFixed(2)` de JavaScript donne 0.13, l'arrondi de Rust 0.12.
#[test]
fn une_duree_a_mi_chemin_est_arrondie_au_dessus() {
    let report = Terminal::new().print("nmap -Pn -sn 10.0.0.46");
    assert!(report.ends_with("scanned in 0.13 seconds\n"), "{report}");
}
