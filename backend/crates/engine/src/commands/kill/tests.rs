use crate::events::GameEvent;
use crate::testing::{Terminal, busy_machine, web_server};

const USAGE: &str =
    "kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]";

fn terminal() -> Terminal {
    Terminal::on(busy_machine(), web_server())
}

fn killed(pid: u32, command: &str, signal: &str) -> GameEvent {
    GameEvent::ProcessKilled {
        host: "10.10.0.2".into(),
        pid,
        command: command.into(),
        signal: signal.into(),
    }
}

fn respawned(terminal: &Terminal) -> Vec<&GameEvent> {
    let events = terminal.events().iter();
    events
        .filter(|event| matches!(event, GameEvent::ProcessRespawned { .. }))
        .collect()
}

#[test]
fn seul_le_proprietaire_ou_root_tue_un_processus() {
    let mut terminal = terminal();
    let refused = "bash: kill: (4242) - Operation not permitted";
    assert_eq!(terminal.fail("kill 4242"), (refused.to_owned(), 1));
    assert!(terminal.process(4242).is_some());
    let refused = "kill: (99999): No such process\nkill: failed to parse argument: 'abc'";
    let output = terminal.run("sudo kill 4242 99999 abc");
    assert_eq!((output.stderr(), output.exit_code()), (refused, 1));
    assert!(terminal.process(4242).is_none());
    let event = killed(4242, "/usr/bin/python3 /opt/app/worker.py", "TERM");
    assert!(terminal.events().contains(&event));
    let gone = "bash: kill: (4242) - No such process";
    assert_eq!(terminal.fail("kill 04242"), (gone.to_owned(), 1));
}

#[test]
fn les_signaux_se_donnent_par_nom_ou_par_numero() {
    let mut terminal = terminal();
    let table = terminal.print("kill -l");
    let first = " 1) SIGHUP\t 2) SIGINT\t 3) SIGQUIT\t 4) SIGILL\t 5) SIGTRAP\n";
    assert!(table.starts_with(first));
    assert!(table.contains("31) SIGSYS\t34) SIGRTMIN\t35) SIGRTMIN+1"));
    assert!(table.ends_with("\t64) SIGRTMAX\t\n"), "{table:?}");
    assert_eq!(terminal.print("kill -l 9 15 137"), "KILL\nTERM\nKILL\n");
    assert_eq!(terminal.print("kill -L SIGKILL int"), "9\n2\n");
    let output = terminal.run("kill -l 9 0 15");
    let refused = "bash: kill: 0: invalid signal specification";
    assert_eq!((output.stdout(), output.stderr()), ("KILL\n", refused));

    let invalid = |spec: &str| {
        (
            format!("bash: kill: {spec}: invalid signal specification"),
            1,
        )
    };
    let missing = format!("bash: kill: -s: option requires an argument\n{USAGE}");
    for (line, expected) in [
        ("kill -FOO 4242", invalid("FOO")),
        ("kill -s 99 4242", invalid("99")),
        ("kill -n TERM 4242", invalid("TERM")),
        ("kill -s", (missing, 2)),
        ("kill", (USAGE.to_owned(), 2)),
        ("kill -9 --", (USAGE.to_owned(), 2)),
        ("kill abc", ("bash: kill: abc: arguments must be process or job IDs".into(), 1)),
        ("kill %1", ("bash: kill: %1: no such job".into(), 1)),
        (
            "kill -- -5",
            (
                "bash: kill: (-5) - (CyberLab) les groupes de processus (0 ou numéro négatif) ne sont pas simulés".into(),
                1,
            ),
        ),
    ] {
        assert_eq!(terminal.fail(line), expected, "{line}");
    }
    let too_many = format!("kill{}", " 1".repeat(65));
    let refused = "bash: /usr/bin/kill: Argument list too long";
    assert_eq!(terminal.fail(&too_many), (refused.to_owned(), 126));

    terminal.run("sudo -s");
    for line in [
        "kill -0 4242",
        "kill -s KILL 4242",
        "kill -n 9 4300",
        "kill -SIGKILL -- 4100",
    ] {
        assert_eq!(terminal.run(line).exit_code(), 0, "{line}");
    }
    let event = killed(4242, "/usr/bin/python3 /opt/app/worker.py", "KILL");
    assert!(terminal.events().contains(&event));
    assert!(terminal.process(4100).is_none());
}

#[test]
fn init_et_les_fils_du_noyau_ignorent_tout() {
    let mut terminal = terminal();
    let refused =
        "bash: kill: (1) - Operation not permitted\nbash: kill: (2) - Operation not permitted";
    assert_eq!(terminal.fail("kill -9 1 2"), (refused.to_owned(), 1));
    assert_eq!(terminal.run("sudo kill -9 1 2").exit_code(), 0);
    assert!(terminal.process(1).is_some() && terminal.process(2).is_some());
    let is_death = |event: &GameEvent| matches!(event, GameEvent::ProcessKilled { .. });
    assert!(!terminal.events().iter().any(is_death));
}

#[test]
fn un_signal_mortel_attend_la_reprise_d_un_processus_arrete() {
    let mut terminal = terminal();
    terminal.run("sudo kill -STOP 4242");
    let shown = terminal.print("ps u -p 4242");
    assert!(shown.contains(" T    08:15 "), "{shown}");
    terminal.run("sudo kill 4242");
    assert!(terminal.process(4242).is_some());
    terminal.run("sudo kill -CONT 4242");
    assert!(terminal.process(4242).is_none());
    let event = killed(4242, "/usr/bin/python3 /opt/app/worker.py", "TERM");
    assert!(terminal.events().contains(&event));
}

#[test]
fn le_terminal_du_joueur_reste_ouvert() {
    let mut terminal = terminal();
    // Un shell interactif ignore TERM.
    assert_eq!(terminal.run("kill $$").exit_code(), 0);
    let kept = |pid: u32, name: &str| {
        let message = format!(
            "bash: kill: ({pid}) - (CyberLab) le terminal de ta machine reste ouvert : {pid} ({name}) n'a pas été arrêté."
        );
        (message, 1)
    };
    assert_eq!(terminal.fail("kill -9 $$"), kept(4302, "bash"));
    assert_eq!(terminal.fail("kill 4301"), kept(4301, "qterminal"));
    assert_eq!(terminal.print("echo $$"), "4302\n");
}

#[test]
fn tuer_son_shell_rend_celui_d_avant_et_arrete_la_ligne() {
    let mut terminal = terminal();
    terminal.run("X=avant; cd /tmp");
    for line in [
        "echo a; kill -9 abc $$; echo jamais",
        "echo a; for i in 1 2; do echo $(kill -9 abc $$); done; echo jamais",
        "echo a; kill -9 abc $$ | cat; echo jamais",
        "echo a; bash -c 'kill -9 abc $$; echo jamais'",
        "echo a; X=1 kill -9 abc $$ && echo jamais",
    ] {
        terminal.run("sudo -s");
        terminal.run("X=pendant; cd /");
        let output = terminal.run(line);
        assert_eq!(output.stdout(), "a\n", "{line}");
        assert!(
            output.stderr().ends_with("process or job IDs\nKilled"),
            "{line}"
        );
        assert_eq!(output.exit_code(), 137, "{line}");
        assert_eq!(terminal.prompt(), "recrue@kali:/tmp$ ", "{line}");
        assert_eq!(terminal.print("echo $? $X"), "137 avant\n");
    }
    let shells = terminal.machine().processes().list().iter();
    assert_eq!(shells.filter(|p| p.terminal() == Some("pts/0")).count(), 1);
}

#[test]
fn tuer_un_shell_du_dessous_ferme_aussi_ceux_du_dessus() {
    let mut terminal = terminal();
    terminal.run("sudo -s");
    let below = terminal.print("echo $$");
    terminal.run("su -");
    assert_eq!(terminal.prompt(), "root@kali:~# ");
    // Le lanceur du premier shell, `sudo -s`.
    let launcher: u32 = below.trim().parse::<u32>().unwrap() - 1;
    let suspended = terminal.fail(&format!("kill -STOP {launcher}"));
    let refused = format!(
        "bash: kill: ({launcher}) - (CyberLab) suspendre un processus de ta propre session n'est pas simulé."
    );
    assert_eq!(suspended, (refused, 1));
    let output = terminal.run(&format!("kill {launcher}"));
    assert_eq!((output.stderr(), output.exit_code()), ("Terminated", 143));
    assert_eq!(terminal.prompt(), "recrue@kali:~$ ");
    assert!(
        terminal
            .events()
            .contains(&killed(launcher, "sudo -s", "TERM"))
    );
}

/// Cron relance la tâche au début de la ligne suivante, un pas d'horloge plus tard, tant que la crontab la lance.
#[test]
fn un_processus_de_cron_revient_a_la_ligne_suivante() {
    let mut terminal = terminal();
    terminal.run("sudo kill 4300");
    assert_eq!(respawned(&terminal), Vec::<&GameEvent>::new());
    terminal.run("echo même heure");
    assert!(respawned(&terminal).is_empty());
    terminal.advance_clock();
    // Une faute de syntaxe ou une ligne blanche ne relance rien.
    terminal.run("echo 'a");
    terminal.run("");
    assert!(respawned(&terminal).is_empty());
    terminal.run("echo rien");
    let event = GameEvent::ProcessRespawned {
        host: "10.10.0.2".into(),
        pid: 4303,
        command: "/bin/sh /usr/local/bin/sync.sh".into(),
        user: "admin".into(),
    };
    assert_eq!(respawned(&terminal), [&event]);
    assert!(terminal.process(4303).is_some());
    // La crontab vidée, il ne revient plus.
    terminal.run("sudo kill 4303");
    terminal.run("sudo -s");
    terminal.run("echo > /var/spool/cron/crontabs/admin");
    terminal.advance_clock();
    terminal.run("echo rien");
    assert_eq!(respawned(&terminal).len(), 1);
}
