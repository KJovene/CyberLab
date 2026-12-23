use super::*;

#[test]
fn un_signal_s_ecrit_par_son_numero_ou_son_nom() {
    let number = |text| Signal::parse(text).map(Signal::number);
    for (text, expected) in [
        ("0", 0),
        ("9", 9),
        ("009", 9),
        ("KILL", 9),
        ("SIGKILL", 9),
        ("kill", 9),
        ("sigterm", 15),
        ("CLD", 17),
        ("SIGIOT", 6),
        ("poll", 29),
        ("RTMIN", 34),
        ("RTMIN+1", 35),
        ("RTMIN+20", 54),
        ("RTMIN-0", 34),
        ("RTMAX-30", 34),
        ("SIGRTMAX", 64),
        // Une lettre de deux octets, dont la majuscule est `S`.
        ("ſIGTERM", 15),
    ] {
        assert_eq!(number(text), Some(expected), "{text}");
    }
    for unknown in [
        "",
        "SIG",
        "ABC",
        "32",
        "33",
        "65",
        "256",
        "+9",
        "-1",
        "9 ",
        "SIGSIGKILL",
        "SIG9",
        "RTMIN-1",
        "RTMAX+1",
        "RTMAX-31",
        "RTMIN+31",
        "RTMIN+030",
        "RTMIN+",
        "RTMIN1",
        &"KILL".repeat(100),
    ] {
        assert_eq!(number(unknown), None, "{unknown}");
    }
}

#[test]
fn chaque_signal_a_un_nom_et_un_texte() {
    let names: Vec<String> = Signal::all().map(Signal::name).collect();
    assert_eq!(names.len(), 62);
    assert_eq!(names[..3], ["HUP", "INT", "QUIT"]);
    assert_eq!(names[30..33], ["SYS", "RTMIN", "RTMIN+1"]);
    assert_eq!(names[46..48], ["RTMIN+15", "RTMAX-14"]);
    assert_eq!(names[61], "RTMAX");
    for signal in Signal::all() {
        assert_eq!(Signal::parse(&signal.name()), Some(signal));
    }
    let text = |name| Signal::parse(name).unwrap().description();
    assert_eq!(text("KILL"), "Killed");
    assert_eq!(text("SEGV"), "Segmentation fault");
    assert_eq!(text("RTMIN"), "Real-time signal 0");
    assert_eq!(text("RTMAX"), "Real-time signal 30");
}

#[test]
fn la_reaction_par_defaut_depend_du_signal() {
    let machine = Machine::web_server();
    let reaction = |name| machine.get(4242).reaction_to(Signal::parse(name).unwrap());
    for name in ["HUP", "KILL", "TERM", "USR1", "PWR", "RTMIN", "RTMAX"] {
        assert_eq!(reaction(name), Reaction::Die, "{name}");
    }
    for name in ["CHLD", "URG", "WINCH"] {
        assert_eq!(reaction(name), Reaction::Ignore, "{name}");
    }
    for name in ["STOP", "TSTP", "TTIN", "TTOU"] {
        assert_eq!(reaction(name), Reaction::Stop, "{name}");
    }
    assert_eq!(reaction("CONT"), Reaction::Continue);
}

#[test]
fn un_shell_interactif_ne_meurt_que_des_signaux_qu_il_n_ignore_pas() {
    let shell = |terminal: Option<&str>| {
        let shell = NewProcess::new("admin", "-bash", START_MS);
        let shell = match terminal {
            Some(terminal) => shell.on_terminal(terminal),
            None => shell,
        };
        shell.with_pid(Pid::new(9))
    };
    let term = Signal::TERM;
    assert_eq!(shell(None).reaction_to(term), Reaction::Die);
    let shell = shell(Some("pts/0"));
    assert!(shell.is_interactive_shell());
    for name in ["INT", "QUIT", "TERM", "TSTP", "TTIN", "TTOU"] {
        let signal = Signal::parse(name).unwrap();
        assert_eq!(shell.reaction_to(signal), Reaction::Ignore, "{name}");
    }
    assert_eq!(shell.reaction_to(Signal::HUP), Reaction::Die);
    assert_eq!(shell.reaction_to(Signal::KILL), Reaction::Die);
    assert_eq!(
        shell.reaction_to(Signal::parse("STOP").unwrap()),
        Reaction::Stop
    );
}
