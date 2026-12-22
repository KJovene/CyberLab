use crate::testing::{
    START_MS, Terminal, administered_by_player, busy_machine, player_machine, web_server,
};
use crate::world::{NewProcess, Percent, Pid};

fn terminal() -> Terminal {
    Terminal::on(busy_machine(), web_server())
}

fn lines(text: &str) -> Vec<&str> {
    text.lines().collect()
}

/// Le terminal du joueur, puis `su` : chaque shell a son lanceur, son numéro `$$` et disparaît avec `exit`.
#[test]
fn chaque_shell_ouvert_a_ses_processus() {
    let mut terminal = terminal();
    let window = terminal.process(4301).unwrap();
    assert_eq!(
        (window.command(), window.user(), window.terminal()),
        ("/usr/bin/qterminal", "recrue", None)
    );
    let shell = terminal.process(4302).unwrap();
    assert_eq!((shell.command(), shell.user()), ("bash", "recrue"));
    assert_eq!(shell.parent(), Pid::new(4301));
    assert_eq!(shell.terminal(), Some("pts/0"));
    assert_eq!(terminal.print("echo $$; echo $(echo $$)"), "4302\n4302\n");

    terminal.run("sudo su -");
    let launcher = terminal.process(4303).unwrap();
    assert_eq!((launcher.command(), launcher.user()), ("su -", "root"));
    assert_eq!(launcher.parent(), Pid::new(4302));
    let shell = terminal.process(4304).unwrap();
    assert_eq!((shell.command(), shell.user()), ("-bash", "root"));
    assert_eq!(shell.parent(), Pid::new(4303));
    assert_eq!(terminal.print("bash -c 'echo $$'"), "4304\n");
    terminal.run("exit");
    assert!(terminal.process(4303).is_none() && terminal.process(4304).is_none());
    assert_eq!(terminal.print("echo $$"), "4302\n");
}

#[test]
fn une_table_pleine_ouvre_un_shell_sans_numero() {
    let mut machine = player_machine().file("/etc/sudoers", crate::testing::NO_PASSWORD);
    for i in 0..1_200 {
        let worker = NewProcess::new("root", format!("/usr/bin/worker --id {i}"), START_MS);
        machine = machine.process(Pid::new(5_000 + i), worker);
    }
    let mut terminal = Terminal::on(machine, web_server());
    let count = |terminal: &Terminal| terminal.machine().processes().list().len();
    assert_eq!(count(&terminal), 1_000);
    let refused = "bash: (CyberLab) le numéro de processus du shell « $$ » n'est pas simulé";
    assert_eq!(terminal.fail("echo $$"), (refused.to_owned(), 1));
    terminal.run("sudo -s");
    assert_eq!(terminal.prompt(), "root@kali:/home/recrue# ");
    assert_eq!(count(&terminal), 1_000);
    let output = terminal.run("ps aux");
    assert_eq!(lines(output.stdout()).len(), 1_000 + 2);
    assert_eq!(terminal.print("exit"), "exit\n");
}

#[test]
fn ps_aux_a_les_colonnes_de_procps() {
    let mut terminal = terminal();
    let output = terminal.print("ps aux");
    let shown = lines(&output);
    assert_eq!(
        shown[..3],
        [
            "USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND",
            "root           1  0.0  0.6 168120 12960 ?        Ss   13:17   0:00 /sbin/init",
            "root           2  0.0  0.0      0     0 ?        S    13:17   0:00 [kthreadd]",
        ]
    );
    let expected = [
        "sauvega+    4100  0.0  0.1   7721  2014 ?        Ss   Dec06   0:00 /usr/bin/rsync --daemon",
        "deploy      4242  1.2  2.1  80222 42292 ?        S    08:15   3:48 /usr/bin/python3 /opt/app/worker.py",
        "admin       4300 97.5  0.4  18597  8056 ?        R    Dec07 908:42 /bin/sh /usr/local/bin/sync.sh",
        "recrue      4301  0.3  4.4 427016 89404 ?        Sl   13:32   0:00 /usr/bin/qterminal",
        "recrue      4302  0.0  0.2   9128  5376 pts/0    Ss   13:32   0:00 bash",
        "recrue      4303  0.0  0.1  10360  3972 pts/0    R+   13:32   0:00 ps aux",
    ];
    assert_eq!(shown[shown.len() - 6..], expected);
}

#[test]
fn les_autres_commandes_du_tube_tournent_aussi() {
    let mut terminal = terminal();
    let output = terminal.print("ps aux | cat -A \"$USER\" 'a b'\\c $(echo x)${X}y | :");
    assert_eq!(output, "");
    // Le premier lit la table, le second n'est pas encore développé.
    terminal.run("ps -f | cat > /tmp/ps; X=1");
    let shown = terminal.print("cat /tmp/ps");
    assert_eq!(
        lines(&shown)[1..],
        [
            "recrue      4302    4301  0 13:32 pts/0    00:00:00 bash",
            "recrue      4306    4302  0 13:32 pts/0    00:00:00 ps -f",
            "recrue      4307    4302  0 13:32 pts/0    00:00:00 cat",
        ]
    );
    let shown = terminal.print("ps -f | cat - \"-$USER-\" 'a  b'\\c $(echo x)${USER}y | cat; true");
    assert_eq!(shown, "");
    let shown = terminal.print("sudo ps -C cat -f | cat; for i in 1; do echo; done | ps -C bash");
    assert!(shown.contains(" cat\n"), "{shown}");
    assert_eq!(
        lines(&shown)
            .iter()
            .filter(|line| line.ends_with(" bash"))
            .count(),
        2
    );
}

/// Le texte d'une commande voisine s'arrête à 4 096 caractères, et ne coûte rien si personne ne le lit.
#[test]
fn le_texte_des_autres_commandes_est_borne() {
    let mut terminal = terminal();
    terminal.run("X=$(printf '%0900000d' 7); Y=$'a\\tb\\177c'");
    let shown = terminal.print("ps -f | : \"$Y\" $X; ps -fC : | cat | : $Y $X");
    assert_eq!(shown, "");
    terminal.run("ps aux > /tmp/ps | : \"$Y\" $X");
    let shown = terminal.print("cat /tmp/ps");
    let sibling = shown.lines().last().unwrap();
    assert!(sibling.contains(" : a?b?c 0000"), "{}", &sibling[..200]);
    let start = sibling.find(": a?b?c").unwrap();
    assert_eq!(sibling.len() - start, 4_096);
}

#[test]
fn les_options_choisissent_les_processus_et_le_format() {
    let mut terminal = terminal();
    let short = "    PID TTY          TIME CMD\n";
    let worker = "   4242 ?        00:03:48 python3\n";
    assert_eq!(
        terminal.print("ps"),
        format!("{short}   4302 pts/0    00:00:00 bash\n   4303 pts/0    00:00:00 ps\n")
    );
    let all = terminal.print("ps -ef");
    let header = "UID          PID    PPID  C STIME TTY          TIME CMD";
    assert_eq!(all.lines().next(), Some(header));
    for line in [
        "admin       4300       1 97 Dec07 ?        15:08:42 /bin/sh /usr/local/bin/sync.sh",
        "root           2       0  0 13:17 ?        00:00:00 [kthreadd]",
    ] {
        assert!(all.lines().any(|shown| shown == line), "{line}\n{all}");
    }
    assert_eq!(terminal.print("ps -u deploy"), format!("{short}{worker}"));
    let init = "      1 ?        00:00:00 init\n";
    for list in [
        "-p 1,4242",
        "-p4242,1",
        "-p 1 -C python3",
        "-p ' 1 ,, 4242'",
    ] {
        assert_eq!(
            terminal.print(&format!("ps {list}")),
            format!("{short}{init}{worker}")
        );
    }
    let none = terminal.run("ps -p 99999");
    assert_eq!((none.stdout(), none.exit_code()), (short, 1));
    let own = terminal.print("ps x");
    assert_eq!(lines(&own)[0], "    PID TTY      STAT   TIME COMMAND");
    assert!(own.contains("   4301 ?        Sl     0:00 /usr/bin/qterminal\n"));
    assert!(own.ends_with(" pts/0    R+     0:00 ps x\n"));
}

#[test]
fn les_formes_non_simulees_et_les_listes_fausses_sont_refusees() {
    let mut terminal = terminal();
    let unsupported = |option: &str| {
        (
            format!(
                "ps: option '{option}' non simulée dans CyberLab. Tape « man ps » pour les options disponibles."
            ),
            2,
        )
    };
    let wrong_list = |what: &str| {
        (
            format!(
                "error: {what}\n\nUsage:\n ps [options]\n\n Try 'ps --help <simple|list|output|threads|misc|all>'\n  or 'ps --help <s|l|o|t|m|a>'\n for additional help text.\n\nFor more details see ps(1)."
            ),
            1,
        )
    };
    for (line, expected) in [
        ("ps --forest", unsupported("--forest")),
        ("ps -eo pid,cmd", unsupported("-o")),
        ("ps auxf", unsupported("f")),
        ("ps -u", wrong_list("list of user names must follow -u")),
        ("ps -ep", wrong_list("list of process IDs must follow -p")),
        ("ps -C", wrong_list("list of command names must follow -C")),
        ("ps -p 1,x", wrong_list("process ID list syntax error")),
        ("ps -u personne", wrong_list("user name does not exist")),
    ] {
        assert_eq!(terminal.fail(line), expected, "{line}");
    }
    terminal.run("L=$(echo {1..1000})");
    assert_eq!(terminal.fail("ps -p \"$L $L $L $L\""), (String::new(), 0));
    let too_long = "ps: (CyberLab) listes de plus de 4096 éléments non simulées";
    for list in ["-p \"$L $L $L $L $L\"", "-p \"$L\" -C \"$L $L $L $L\""] {
        let refused = (too_long.to_owned(), 1);
        assert_eq!(terminal.fail(&format!("ps {list}")), refused);
    }
}

/// Une tâche à 100 % du processeur pendant deux jours et demi : les jours ont deux chiffres.
#[test]
fn le_temps_unix_ecrit_les_jours_sur_deux_chiffres() {
    let machine = |hours: i64| {
        let process = NewProcess::new("recrue", "calcul", START_MS - hours * 3_600_000)
            .with_cpu(Percent::tenths(1_000));
        let machine = busy_machine().process(Pid::new(4400), process);
        Terminal::on(machine, web_server()).print("ps -p 4400")
    };
    for (hours, time) in [
        (23, "23:00:00"),
        (24, "01-00:00:00"),
        (60, "02-12:00:00"),
        (239, "09-23:00:00"),
        (240, "10-00:00:00"),
    ] {
        let shown = machine(hours);
        assert!(shown.contains(&format!(" {time} calcul\n")), "{shown}");
    }
}

/// Chaque shell ouvert garde la commande qui l'a ouvert : elle ne doit pas remplir la mémoire.
#[test]
fn la_commande_qui_ouvre_un_shell_est_coupee_dans_la_table() {
    let mut terminal = Terminal::on(administered_by_player(), web_server());
    terminal.run("S=$(printf 's%.0s' {1..1000}); S=$S$S$S$S$S");
    terminal.run("sudo -$S");
    assert_eq!(terminal.print("whoami"), "root\n");
    let shell: u32 = terminal.print("echo $$").trim().parse().unwrap();
    let launcher = terminal.process(shell - 1).unwrap().command();
    assert!(launcher.starts_with("sudo -sss"), "{launcher}");
    assert_eq!(launcher.len(), 4_096);
}
