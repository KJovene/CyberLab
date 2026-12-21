use super::*;

fn killed(pid: u32, command: &str, signal: &str) -> GameEvent {
    GameEvent::ProcessKilled {
        host: "10.10.0.10".to_owned(),
        pid,
        command: command.to_owned(),
        signal: signal.to_owned(),
    }
}

fn service_killed(service: &str, state: ServiceState) -> GameEvent {
    GameEvent::ServiceChanged {
        host: "10.10.0.10".to_owned(),
        service: service.to_owned(),
        action: ServiceAction::Killed,
        state,
    }
}

#[test]
fn chacun_ne_tue_que_ses_processus() {
    let mut machine = Machine::web_server();
    let refused = machine.signal_as("admin", 4242, Signal::TERM);
    assert_eq!(refused, SignalOutcome::NotPermitted);
    // Même pour vérifier, et même pour init.
    assert_eq!(
        machine.signal_as("admin", 4242, Signal::PROBE),
        SignalOutcome::NotPermitted
    );
    assert_eq!(
        machine.signal_as("admin", 1, Signal::TERM),
        SignalOutcome::NotPermitted
    );
    assert!(machine.has(4242));

    let SignalOutcome::Sent(SignalEffect::Killed(death)) =
        machine.signal_as("deploy", 4242, Signal::TERM)
    else {
        panic!("le processus est à deploy");
    };
    let expected = [killed(4242, "/usr/bin/python3 /opt/app/worker.py", "TERM")];
    assert_eq!(death.events("10.10.0.10"), expected);
    assert_eq!(death.stopped_unit(), None);
    assert!(!machine.has(4242));
    let gone = machine.signal_as("deploy", 4242, Signal::TERM);
    assert_eq!(gone, SignalOutcome::NoSuchProcess);
}

#[test]
fn le_signal_0_verifie_sans_rien_faire() {
    let mut machine = Machine::web_server();
    assert_eq!(machine.signal(4242, "0"), SignalEffect::Probed);
    assert_eq!(machine.signal(1, "0"), SignalEffect::Probed);
    assert!(machine.has(4242));
}

#[test]
fn init_et_le_noyau_ignorent_tout_meme_de_root() {
    let mut machine = Machine::web_server();
    for pid in [1, 2, 13] {
        for signal in ["KILL", "STOP", "TERM", "HUP", "CONT"] {
            assert_eq!(machine.signal(pid, signal), SignalEffect::Ignored);
        }
        assert!(machine.has(pid));
    }
}

#[test]
fn un_processus_arrete_meurt_a_sa_reprise() {
    let mut machine = Machine::web_server();
    assert_eq!(machine.signal(4100, "STOP"), SignalEffect::Stopped);
    assert_eq!(machine.get(4100).state(), "Ts");
    assert_eq!(machine.signal(4100, "INT"), SignalEffect::Postponed);
    // Le dernier signal reçu remplace le précédent.
    assert_eq!(machine.signal(4100, "TERM"), SignalEffect::Postponed);
    assert_eq!(machine.signal(4100, "WINCH"), SignalEffect::Ignored);
    // Le signal qui l'a tué est celui qui attendait, pas CONT.
    let events = machine.kill(4100, "CONT");
    assert_eq!(events, [killed(4100, "/usr/bin/rsync --daemon", "TERM")]);
    assert!(!machine.has(4100));
}

#[test]
fn un_processus_arrete_reprend_ou_meurt_de_kill() {
    let mut machine = Machine::web_server();
    machine.signal(4242, "TSTP");
    assert_eq!(machine.signal(4242, "CONT"), SignalEffect::Continued);
    assert!(!machine.get(4242).is_stopped());
    machine.signal(4242, "STOP");
    machine.kill(4242, "KILL");
    assert!(!machine.has(4242));
}

#[test]
fn un_signal_temps_reel_tue() {
    let mut machine = Machine::web_server();
    let events = machine.kill(4100, "RTMIN+3");
    assert_eq!(events, [killed(4100, "/usr/bin/rsync --daemon", "RTMIN+3")]);
}

#[test]
fn hup_fait_relire_sa_configuration_au_processus_principal() {
    let mut machine = Machine::web_server();
    assert_eq!(machine.signal(608, "HUP"), SignalEffect::Reloaded);
    machine.signal(608, "STOP");
    assert_eq!(machine.signal(608, "HUP"), SignalEffect::Reloaded);
    // Un ouvrier en meurt.
    machine.kill(609, "HUP");
}

#[test]
fn tuer_le_processus_principal_arrete_son_unite() {
    let mut machine = Machine::web_server();
    // nginx (`Restart=no`) : fin propre, avec ses ouvriers.
    let events = machine.kill(608, "TERM");
    assert_eq!(events[1], service_killed("nginx", ServiceState::Inactive));
    assert!(machine.running("nginx").is_empty());
    assert_eq!(
        machine.table().unit_state("nginx"),
        Some(ServiceState::Inactive)
    );
    assert_eq!(machine.table().main_pid("nginx"), None);
    assert_eq!(machine.ports(), [22]);
    assert!(machine.host().service_on(80).is_none());
}

#[test]
fn systemd_relance_selon_la_regle_de_l_unite() {
    let mut machine = Machine::web_server();
    // sshd (`Restart=on-failure`) : relancé après KILL ; 4301 est pris par `sshd -t`.
    let events = machine.kill(600, "KILL");
    assert_eq!(events[1], service_killed("ssh", ServiceState::Active));
    assert_eq!(machine.running("sshd"), [4302]);
    assert_eq!(machine.ports(), [22, 80]);
    let events = machine.kill(4302, "TERM");
    assert_eq!(events[1], service_killed("ssh", ServiceState::Inactive));
    // Démon de base (`Restart=always`) : relancé même après une fin propre.
    let events = machine.kill(233, "TERM");
    assert_eq!(
        events[1],
        service_killed("systemd-journald", ServiceState::Active)
    );
    assert_eq!(machine.running("journald"), [4303]);
    // nginx (`Restart=no`) : en échec.
    let events = machine.kill(608, "KILL");
    assert_eq!(events[1], service_killed("nginx", ServiceState::Failed));
}

#[test]
fn une_unite_declaree_est_relancee_avec_les_processus_de_la_mission() {
    let render = |command| NewProcess::new("appli", command, START_MS - 5_000).of_service("ssh");
    let mut machine = Machine::new(
        HostBuilder::new("10.10.0.10", "web01", "Linux")
            .service(service(22, "ssh", "OpenSSH 8.9"))
            .process(Pid::new(813), render("aide").child_of(Pid::new(812)))
            .process(Pid::new(812), render("maitre"))
            .process(Pid::new(814), render("ailleurs").child_of(Pid::new(512))),
    );
    machine.kill(812, "KILL");
    let started: Vec<(u32, u32, &str)> = machine.table().list()[20..]
        .iter()
        .map(|process| {
            (
                process.pid().get(),
                process.parent().get(),
                process.command(),
            )
        })
        .collect();
    assert_eq!(
        started,
        [(815, 1, "maitre"), (816, 815, "aide"), (817, 1, "ailleurs")]
    );
    assert_eq!(machine.get(816).started_at_ms(), START_MS);
}

#[test]
fn un_service_dont_le_processus_principal_est_arrete_n_ecoute_plus() {
    let mut machine = Machine::web_server();
    machine.signal(608, "STOP");
    assert_eq!(machine.ports(), [22]);
    assert_eq!(
        machine.table().unit_state("nginx"),
        Some(ServiceState::Active)
    );
    machine.signal(608, "CONT");
    assert_eq!(machine.ports(), [22, 80]);
    // Un ouvrier arrêté n'y change rien.
    machine.signal(609, "STOP");
    assert_eq!(machine.ports(), [22, 80]);
}
