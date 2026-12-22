use crate::testing::{Terminal, administered_by_player, web_server};

const AT_HOME: &str = "(CyberLab) Tu es déjà sur ta machine.\n";

#[test]
fn sur_la_machine_du_joueur_exit_ne_ferme_rien_mais_finit_la_ligne() {
    let mut terminal = Terminal::new();
    let output = terminal.run("echo a; exit 3; echo b");
    assert_eq!(output.stdout(), format!("a\n{AT_HOME}"));
    assert_eq!(output.exit_code(), 3);
    assert_eq!(terminal.print("echo $?"), "3\n");
    // Sans code : celui de la dernière commande.
    assert_eq!(terminal.run("false; exit").exit_code(), 1);
    let output = terminal.run("for i in 1 2; do echo $i; exit; done; echo b");
    assert_eq!(output.stdout(), format!("1\n{AT_HOME}"));
}

#[test]
fn le_code_est_ramene_entre_0_et_255() {
    let mut terminal = Terminal::new();
    for (code, expected) in [
        ("256", 0),
        ("-1", 255),
        ("+7", 7),
        ("007", 7),
        // Au-delà de 2^53, JavaScript arrondit : 10^18 est un multiple de 256.
        ("999999999999999999", 0),
    ] {
        let output = terminal.run(&format!("exit {code}"));
        assert_eq!(output.exit_code(), expected, "{code}");
    }
    for code in ["x", "1.5", "", "1000000000000000000", "0x1"] {
        let message = format!("bash: exit: {code}: numeric argument required");
        assert_eq!(terminal.fail(&format!("exit '{code}'")), (message, 2));
    }
    let output = terminal.run("exit 1 2; echo suite");
    assert_eq!(output.stderr(), "bash: exit: too many arguments");
    assert_eq!((output.stdout(), output.exit_code()), ("suite\n", 0));
}

#[test]
fn exit_ne_finit_que_son_sous_shell_ou_son_script() {
    let mut terminal = Terminal::new();
    for (line, shown) in [
        ("echo $(echo a; exit 4; echo b); echo $?", "a\n0\n"),
        ("X=$(exit 4); echo $?", "4\n"),
        ("echo a | exit 2; echo $?", "2\n"),
        ("bash -c 'echo a; exit 5; echo b'; echo $?", "a\n5\n"),
        ("bash -c 'echo a | exit 5; echo b'", "b\n"),
    ] {
        assert_eq!(terminal.print(line), shown, "{line}");
    }
}

#[test]
fn chaque_shell_ferme_dit_comment_il_etait_ouvert() {
    let mut terminal = Terminal::on(administered_by_player(), web_server());
    for (line, message) in [
        ("sudo -i", "logout\n"),
        ("sudo -s", "exit\n"),
        ("sudo su -", "logout\n"),
        ("sudo su admin", "exit\n"),
    ] {
        terminal.run(line);
        assert!(!terminal.prompt().starts_with("recrue"), "{line}");
        let output = terminal.run("false; exit; echo jamais");
        assert_eq!(
            (output.stdout(), output.exit_code()),
            (message, 1),
            "{line}"
        );
        assert_eq!(terminal.prompt(), "recrue@kali:~$ ");
        assert_eq!(terminal.print("echo $?"), "1\n");
    }
}

/// Un `exit` lu par `source` ferme le shell courant ; le reste de la ligne n'est pas exécuté.
#[test]
fn un_exit_dans_un_fichier_source_ferme_le_shell() {
    let machine = administered_by_player().file("/srv/fin.sh", "echo a\nexit 6\necho b\n");
    let mut terminal = Terminal::on(machine, web_server());
    terminal.run("sudo -s");
    let output = terminal.run("source /srv/fin.sh; echo c");
    assert_eq!((output.stdout(), output.exit_code()), ("a\nexit\n", 6));
    assert_eq!(terminal.prompt(), "recrue@kali:~$ ");
}
