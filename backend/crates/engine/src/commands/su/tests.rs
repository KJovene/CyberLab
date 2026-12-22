use crate::events::{GameEvent, SwitchCommand};
use crate::testing::{Terminal, player_machine, shared_machine, web_server};
use crate::world::Account;

fn terminal() -> Terminal {
    Terminal::on(shared_machine(), web_server())
}

#[test]
fn un_mot_de_passe_juste_change_d_utilisateur_et_exit_revient() {
    let mut terminal = terminal();
    let output = terminal.run("su admin");
    assert_eq!((output.stdout(), output.stderr()), ("", ""));
    assert_eq!(terminal.prompt(), "Password: ");
    assert!(output.is_masked());
    let failure = ("su: Authentication failure".to_owned(), 1);
    assert_eq!(terminal.fail("mauvais"), failure);
    assert_eq!(terminal.prompt(), "recrue@kali:~$ ");
    assert_eq!(terminal.print("echo $?"), "1\n");
    assert_eq!(terminal.run("cat /srv/partage/secret.txt").exit_code(), 1);

    terminal.run("su admin");
    let output = terminal.run("Adm1n-pw");
    assert_eq!((output.exit_code(), output.is_masked()), (0, false));
    assert_eq!(terminal.prompt(), "admin@kali:/home/recrue$ ");
    assert_eq!(terminal.print("whoami; pwd"), "admin\n/home/recrue\n");
    let secret = terminal.print("cat /srv/partage/secret.txt");
    assert_eq!(secret, "motif confidentiel\n");
    let event = GameEvent::UserSwitched {
        host: "10.10.0.2".into(),
        from: "recrue".into(),
        to: "admin".into(),
        via: SwitchCommand::Su,
    };
    assert!(terminal.events().contains(&event));
    assert_eq!(terminal.print("exit"), "exit\n");
    assert_eq!(terminal.print("whoami"), "recrue\n");
}

#[test]
fn un_shell_de_connexion_ouvre_le_dossier_et_les_variables_du_compte() {
    let mut terminal = terminal();
    terminal.run("export X=1");
    terminal.run("su - admin");
    terminal.run("Adm1n-pw");
    assert_eq!(terminal.prompt(), "admin@kali:~$ ");
    let shown = terminal.print("pwd; echo $HOME $USER \"[$X]\"");
    assert_eq!(shown, "/home/admin\n/home/admin admin []\n");
    assert_eq!(terminal.print("exit"), "logout\n");
    // Sans « - », le shell garde les variables, sauf celles qui décrivent le compte.
    terminal.run("umask 077");
    terminal.run("su admin");
    terminal.run("Adm1n-pw");
    let shown = terminal.print("echo $HOME $USER $LOGNAME $X; X=2; umask");
    assert_eq!(shown, "/home/admin admin admin 1\n0022\n");
    terminal.run("exit");
    assert_eq!(terminal.print("echo $USER $X; umask"), "recrue 1\n0077\n");
}

#[test]
fn les_refus_n_ouvrent_aucune_saisie() {
    let mut terminal = terminal();
    let unknown = "su: user personne does not exist or the user entry does not contain all the required fields";
    let alone = "(CyberLab) tape « su » seule sur sa ligne, sans ;, &&, ||, | ni > : par exemple « su admin ».";
    let command = "(CyberLab) les arguments passés au shell (« su admin -c ») ne sont pas simulés : tape « su admin », puis la commande.";
    let option =
        "su: option '-c' non simulée dans CyberLab. Tape « man su » pour les options disponibles.";
    for (line, message, status) in [
        ("su personne", unknown, 1),
        ("echo a; su admin", alone, 1),
        ("su admin | :", alone, 0),
        ("X=1 su admin", alone, 1),
        ("su admin -c id", command, 2),
        ("su -c id", option, 2),
    ] {
        assert_eq!(terminal.fail(line), (message.to_owned(), status), "{line}");
        assert_eq!(terminal.prompt(), "recrue@kali:~$ ", "{line}");
    }
    // Root est verrouillé : un mot de passe vide n'ouvre rien.
    terminal.run("su");
    assert_eq!(terminal.fail("").0, "su: Authentication failure");
}

#[test]
fn un_dossier_personnel_absent_est_signale() {
    let lea = Account::new("lea", "secret").with_home("/data/lea");
    let mut terminal = Terminal::on(player_machine().account(lea), web_server());
    terminal.run("su - lea");
    let warning = "su: warning: cannot change directory to /data/lea: No such file or directory";
    assert_eq!(terminal.fail("secret"), (warning.to_owned(), 0));
    assert_eq!(terminal.prompt(), "lea@kali:/$ ");
}
