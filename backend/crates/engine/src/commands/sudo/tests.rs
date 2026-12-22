use crate::events::{GameEvent, SwitchCommand};
use crate::shell::ExecOutput;
use crate::testing::{
    FakeCommand, NO_PASSWORD, Terminal, administered_by_player, shared_machine, web_server,
};

fn terminal() -> Terminal {
    Terminal::on(shared_machine(), web_server())
}

fn with_sudoers(text: &str) -> Terminal {
    let machine = shared_machine().file("/etc/sudoers", text);
    Terminal::on(machine, web_server())
}

fn switches(terminal: &Terminal) -> Vec<&GameEvent> {
    let events = terminal.events().iter();
    events
        .filter(|event| matches!(event, GameEvent::UserSwitched { .. }))
        .collect()
}

fn switched(from: &str, to: &str) -> GameEvent {
    GameEvent::UserSwitched {
        host: "10.10.0.2".into(),
        from: from.into(),
        to: to.into(),
        via: SwitchCommand::Sudo,
    }
}

fn alone(example: &str) -> String {
    format!(
        "(CyberLab) tape « sudo » seule sur sa ligne, sans ;, &&, ||, | ni > : par exemple « {example} »."
    )
}

fn shown(output: &ExecOutput) -> (&str, &str, u8) {
    (output.stdout(), output.stderr(), output.exit_code())
}

#[test]
fn la_liste_des_regles_est_celle_de_sudo() {
    let mut terminal = terminal();
    let output = terminal.run("sudo -l");
    assert_eq!(shown(&output), ("", "", 0));
    assert!(output.is_masked());
    assert_eq!(terminal.prompt(), "[sudo] password for recrue: ");
    let expected = [
        "Matching Defaults entries for recrue on kali:",
        "    env_reset, mail_badpass, secure_path=/usr/local/sbin\\:/usr/local/bin\\:/usr/sbin\\:/usr/bin\\:/sbin\\:/bin, use_pty",
        "",
        "User recrue may run the following commands on kali:",
        "    (ALL : ALL) ALL",
        "",
    ];
    assert_eq!(terminal.print("recrue"), expected.join("\n"));
}

#[test]
fn le_mot_de_passe_est_demande_puis_retenu() {
    let mut terminal = terminal();
    let refused = "cat: /etc/shadow: Permission denied";
    assert_eq!(terminal.fail("cat /etc/shadow"), (refused.to_owned(), 1));
    terminal.run("sudo cat /etc/shadow");
    let again = ("Sorry, try again.".to_owned(), 0);
    assert_eq!(terminal.fail("faux"), again);
    let output = terminal.run("recrue");
    assert!(output.stdout().starts_with("root:*:"));
    assert_eq!(output.exit_code(), 0);
    let read = GameEvent::FileRead {
        host: "10.10.0.2".into(),
        path: "/etc/shadow".into(),
    };
    assert!(terminal.events().contains(&read));
    assert_eq!(switches(&terminal), [&switched("recrue", "root")]);
    // Le mot de passe retenu, sudo marche dans une ligne composée.
    assert_eq!(terminal.print("sudo whoami && sudo id -u"), "root\n0\n");
    assert_eq!(terminal.print("whoami"), "recrue\n");
}

#[test]
fn sudo_k_oublie_le_mot_de_passe_et_trois_echecs_abandonnent() {
    let mut terminal = terminal();
    terminal.run("sudo id");
    terminal.run("recrue");
    assert_eq!(shown(&terminal.run("sudo -k")), ("", "", 0));
    let refused = terminal.run("sudo whoami; echo fin");
    assert_eq!(shown(&refused), ("fin\n", alone("sudo whoami").as_str(), 0));
    terminal.run("false");
    terminal.run("sudo whoami");
    for wrong in ["", "b"] {
        let output = terminal.run(wrong);
        assert_eq!(shown(&output), ("", "Sorry, try again.", 0));
        assert!(output.is_masked());
    }
    let failure = "sudo: 3 incorrect password attempts";
    assert_eq!(terminal.fail("c"), (failure.to_owned(), 1));
    assert_eq!(terminal.prompt(), "recrue@kali:~$ ");
    assert_eq!(terminal.print("echo $?"), "1\n");
}

/// L'authentification vaut moins de 15 minutes, et chaque usage repart de zéro.
#[test]
fn le_mot_de_passe_est_redemande_apres_exactement_quinze_minutes() {
    let mut terminal = terminal();
    let wait = |terminal: &mut Terminal, seconds: u32| {
        for _ in 0..seconds {
            terminal.advance_clock();
        }
    };
    terminal.run("sudo id");
    terminal.run("recrue");
    wait(&mut terminal, 899);
    assert_eq!(terminal.print("sudo whoami"), "root\n");
    wait(&mut terminal, 899);
    assert_eq!(terminal.print("sudo whoami"), "root\n", "prolongée");
    wait(&mut terminal, 900);
    terminal.run("sudo whoami");
    assert_eq!(terminal.prompt(), "[sudo] password for recrue: ");
}

#[test]
fn hors_de_sudoers_commande_interne_utilisateur_inconnu() {
    let mut terminal = terminal();
    terminal.run("su admin");
    terminal.run("Adm1n-pw");
    terminal.run("sudo id");
    let refused = "admin is not in the sudoers file.";
    assert_eq!(terminal.fail("Adm1n-pw"), (refused.to_owned(), 1));
    // Un utilisateur sans règle n'est pas retenu.
    terminal.run("sudo -l");
    let refused = "Sorry, user admin may not run sudo on kali.";
    assert_eq!(terminal.fail("Adm1n-pw"), (refused.to_owned(), 1));
    terminal.run("exit");
    terminal.run("sudo cd /root");
    let refused = "sudo: cd: command not found";
    assert_eq!(terminal.fail("recrue"), (refused.to_owned(), 1));
    assert_eq!(terminal.print("sudo -u admin whoami"), "admin\n");
    let refused = "sudo: unknown user personne";
    assert_eq!(terminal.fail("sudo -u personne id").0, refused);
}

#[test]
fn une_regle_nopasswd_dispense_du_mot_de_passe_partout() {
    let mut terminal = with_sudoers("recrue ALL=(root) NOPASSWD: /usr/bin/cat, /bin/id\n");
    let secret = "motif confidentiel\n";
    let piped = terminal.print("sudo cat /srv/partage/secret.txt | cat");
    assert_eq!(piped, secret);
    let looped = "for f in /srv/partage/secret.txt; do sudo cat $f; done; echo ok";
    assert_eq!(terminal.print(looped), format!("{secret}ok\n"));
    assert_eq!(terminal.print("X=$(sudo id -u); echo $X"), "0\n");
    let list = "User recrue may run the following commands on kali:\n    (root) NOPASSWD: /usr/bin/cat, /bin/id\n";
    assert_eq!(terminal.print("sudo -l"), list);
    let refused = terminal.run("sudo env; echo fin");
    assert_eq!(refused.stderr(), alone("sudo env"));
    terminal.run("sudo env");
    let refused = "Sorry, user recrue is not allowed to execute '/usr/bin/env' as root on kali.";
    assert_eq!(terminal.fail("recrue"), (refused.to_owned(), 1));
}

#[test]
fn sudo_i_ouvre_un_shell_de_root() {
    let mut terminal = terminal();
    terminal.run("sudo -i");
    terminal.run("recrue");
    assert_eq!(terminal.prompt(), "root@kali:~# ");
    assert_eq!(terminal.print("pwd; id -u"), "/root\n0\n");
    terminal.run("exit");
    assert_eq!(terminal.prompt(), "recrue@kali:~$ ");
    // L'authentification est celle du shell : retenue ici, à refaire dans un nouveau.
    terminal.run("sudo -s");
    assert_eq!(terminal.prompt(), "root@kali:/home/recrue# ");
}

#[test]
fn chaque_utilisateur_a_sa_propre_authentification() {
    let mut terminal = with_sudoers("recrue ALL=(admin) ALL\nadmin ALL=(ALL:ALL) ALL\n");
    terminal.run("sudo -u admin id");
    assert_eq!(
        terminal.print("recrue"),
        "uid=1001(admin) gid=1001(admin) groups=1001(admin)\n"
    );
    assert_eq!(terminal.print("sudo -u admin sudo cat /etc/shadow"), "");
    assert_eq!(terminal.prompt(), "[sudo] password for admin: ");
    assert_eq!(terminal.fail("recrue").0, "Sorry, try again.");
    assert!(terminal.print("Adm1n-pw").starts_with("root:*:"));
    assert_eq!(terminal.print("whoami"), "recrue\n");
}

#[test]
fn les_regles_ecartees_sont_annoncees_avant_la_commande() {
    let sudoers = "Defaults env_reset\nDefaults:recrue !lecture\nrecrue ALL=(ALL) NOPASSWD: su\n\
        recrue , admin ALL = (root) NOPASSWD: /usr/bin/id, /usr/bin/cat, !/usr/bin/cat /etc/shadow\n\
        @includedir /etc/sudoers.d\n";
    let machine = shared_machine().file("/etc/sudoers", sudoers).file(
        "/etc/sudoers.d/recrue",
        "recrue ALL=(root) NOPASSWD: /usr/bin/env\n",
    );
    let mut terminal = Terminal::on(machine, web_server());
    let warning = "sudo: (CyberLab) règle non simulée, écartée (/etc/sudoers, ligne 2 : « Defaults:recrue » non simulé)\n\
        sudo: (CyberLab) règle non simulée, écartée (/etc/sudoers, ligne 3 : commande « su » (alias ou chemin relatif))";
    let output = terminal.run("sudo id");
    let id = "uid=0(root) gid=0(root) groups=0(root)\n";
    assert_eq!(shown(&output), (id, warning, 0));
    let refused = terminal.run("sudo cat /etc/hosts 2>/dev/null; sudo cat /etc/shadow");
    let message = format!("{warning}\n{}", alone("sudo cat /etc/shadow"));
    assert_eq!(refused.stderr(), message);
    let list = [
        "Matching Defaults entries for recrue on kali:",
        "    env_reset",
        "",
        "User recrue may run the following commands on kali:",
        "    (root) NOPASSWD: /usr/bin/id, /usr/bin/cat, !/usr/bin/cat /etc/shadow",
        "    (root) NOPASSWD: /usr/bin/env",
        "",
    ];
    assert_eq!(terminal.print("sudo -l 2>/dev/null"), list.join("\n"));
}

#[test]
fn une_restriction_non_simulee_refuse_sudo() {
    let refused = |line: u32, reason: &str| {
        let message = format!(
            "sudo: (CyberLab) règle non simulée (/etc/sudoers, ligne {line} : {reason}) : sudo refusé par prudence"
        );
        (message, 1)
    };
    for (sudoers, line, reason) in [
        (
            "Cmnd_Alias SHELLS = /bin/bash\nrecrue ALL=(ALL) NOPASSWD: ALL\nrecrue ALL=(ALL) NOPASSWD: !SHELLS\n",
            3,
            "commande « !SHELLS » (alias ou chemin relatif)",
        ),
        (
            "recrue ALL=(ALL) NOPASSWD: ALL\nrecrue ALL=(ALL) NOPASSWD: !su\n",
            2,
            "commande « !su » (alias ou chemin relatif)",
        ),
        (
            "#1000 ALL=(ALL) NOPASSWD: ALL, !/usr/bin/su\nrecrue ALL=(ALL) NOPASSWD: ALL\n",
            1,
            "nom « #1000 »",
        ),
        (
            "%sudo ALL=(ALL:ALL) ALL\nn'importe quoi\n",
            2,
            "syntaxe non reconnue",
        ),
    ] {
        let mut terminal = with_sudoers(sudoers);
        for command in ["sudo su", "sudo -l", "sudo id"] {
            assert_eq!(terminal.fail(command), refused(line, reason), "{command}");
        }
        assert_eq!(terminal.prompt(), "recrue@kali:~$ ");
    }
}

/// Une commande qui refuse d'ouvrir son shell hors d'une ligne seule ne change pas l'identité.
#[test]
fn l_identite_ne_change_que_si_la_commande_demarre() {
    let mut terminal = with_sudoers(NO_PASSWORD);
    let su_alone = "(CyberLab) tape « su » seule sur sa ligne, sans ;, &&, ||, | ni > : par exemple « su admin ».";
    let output = terminal.run("sudo su; whoami");
    assert_eq!(shown(&output), ("recrue\n", su_alone, 0));
    for (line, example) in [
        ("echo a; sudo -u admin sudo -i", "sudo -i"),
        ("sudo sudo -i", "sudo -i"),
        ("sudo -u admin sudo -s", "sudo -s"),
    ] {
        let refused = terminal.run(line);
        assert_eq!(refused.stderr(), alone(example), "{line}");
        assert_eq!(refused.exit_code(), 1, "{line}");
        assert_eq!(terminal.prompt(), "recrue@kali:~$ ");
    }
    assert_eq!(switches(&terminal), Vec::<&GameEvent>::new());
    assert_eq!(terminal.print("sudo whoami; echo fin"), "root\nfin\n");
    let to_root = switched("recrue", "root");
    assert_eq!(switches(&terminal), [&to_root]);
    // Seul sur sa ligne, `sudo su` ouvre bien un shell.
    terminal.run("sudo su");
    assert_eq!(terminal.prompt(), "root@kali:/home/recrue# ");
}

#[test]
fn un_script_lance_par_sudo_n_est_pas_simule() {
    let machine = administered_by_player().file("/home/recrue/a.sh", "echo a\n");
    let mut terminal = Terminal::on(machine, web_server());
    let refused = |example: &str| {
        let message = format!(
            "(CyberLab) un script lancé par un autre programme (sudo, xargs, find -exec, env) n'est pas simulé : tape « {example} » directement."
        );
        (message, 126)
    };
    for (line, example) in [
        ("sudo bash a.sh", "bash fichier"),
        ("sudo bash -c id", "bash -c …"),
        ("sudo bash -- -c", "bash -c …"),
        ("sudo sh -- a.sh", "sh fichier"),
        ("sudo ./a.sh x", "./a.sh x"),
    ] {
        assert_eq!(terminal.fail(line), refused(example), "{line}");
    }
    let missing = ("bash: -c: option requires an argument".to_owned(), 2);
    assert_eq!(terminal.fail("sudo bash -c"), missing);
}

#[test]
fn une_commande_pas_encore_portee_arrete_la_ligne_sous_sudo_aussi() {
    let mut terminal = with_sudoers(NO_PASSWORD);
    let refused = "(CyberLab) pas encore porté : la commande « ls »";
    for line in [
        "sudo ls; echo b",
        "sudo /usr/bin/ls; echo b",
        "sudo sudo ls | cat; echo b",
    ] {
        let output = terminal.run(line);
        assert_eq!(shown(&output), ("", refused, 1), "{line}");
    }
    // Interdite, elle a la réponse de sudo.
    let mut terminal = with_sudoers("recrue ALL=(root) NOPASSWD: ALL, !/usr/bin/ls\n");
    terminal.run("sudo ls");
    let refused = "Sorry, user recrue is not allowed to execute '/usr/bin/ls' as root on kali.";
    assert_eq!(terminal.fail("recrue"), (refused.to_owned(), 1));
}

#[test]
fn un_sudo_dans_un_autre_est_borne() {
    let mut terminal = with_sudoers(NO_PASSWORD);
    let nested = |levels: usize| format!("{}whoami", "sudo ".repeat(levels));
    assert_eq!(terminal.print(&nested(64)), "root\n");
    let limit = "bash: (CyberLab) niveau d'imbrication (scripts, bash -c, source, $(…), for, xargs, find -exec) limité à 64";
    let output = terminal.run(&format!("{}; echo b", nested(65)));
    assert_eq!(shown(&output), ("", limit, 1));
}

/// Une limite atteinte par la commande lancée après le mot de passe ferme la saisie, sans toucher à `$?`.
#[test]
fn une_commande_arretee_apres_le_mot_de_passe_rend_l_invite() {
    const LOOP: FakeCommand = FakeCommand {
        name: "sans-fin",
        run: |context| {
            let arguments = context.arguments().to_vec();
            context
                .run_command("sans-fin", &arguments)
                .map(|r| r.unwrap())
        },
    };
    let mut terminal = terminal().with_commands([LOOP]);
    terminal.run("sudo sans-fin");
    let output = terminal.run("recrue");
    assert!(
        output.stderr().ends_with("limité à 64"),
        "{}",
        output.stderr()
    );
    assert_eq!(output.exit_code(), 1);
    assert_eq!(terminal.prompt(), "recrue@kali:~$ ");
    assert_eq!(terminal.print("echo $?; whoami"), "0\nrecrue\n");
}

/// Une commande vide n'a rien à montrer en exemple.
#[test]
fn une_commande_vide_donne_sudo_l_en_exemple() {
    let mut terminal = terminal();
    for (line, example) in [
        ("sudo ''; echo $?", "sudo -l"),
        ("sudo '' x; echo $?", "sudo  x"),
        ("sudo id ''; echo $?", "sudo id "),
    ] {
        let output = terminal.run(line);
        assert_eq!(
            shown(&output),
            ("1\n", alone(example).as_str(), 0),
            "{line}"
        );
    }
}
