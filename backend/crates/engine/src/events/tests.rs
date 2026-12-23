use serde_json::{Value, json};

use super::event_log::{MAX_COMMAND_RUN_EVENTS, MAX_EVENTS};
use super::*;

fn command(name: &str) -> GameEvent {
    GameEvent::CommandRun { name: name.into() }
}

fn discovered(host: impl Into<String>) -> GameEvent {
    GameEvent::HostDiscovered { host: host.into() }
}

fn modified(path: &str) -> GameEvent {
    GameEvent::FileModified {
        host: "10.10.0.2".into(),
        path: path.into(),
    }
}

fn hint(level: u8) -> GameEvent {
    GameEvent::HintUsed {
        objective_id: "o".into(),
        level,
    }
}

fn log_of(events: impl IntoIterator<Item = GameEvent>) -> EventLog {
    let mut log = EventLog::default();
    for event in events {
        log.emit(event);
    }
    log
}

#[test]
fn conserve_les_evenements_dans_l_ordre() {
    let events = [command("ls"), discovered("10.10.0.5")];
    assert_eq!(log_of(events.clone()).all(), events);
}

#[test]
fn garde_un_nombre_borne_de_command_run_mais_toujours_les_autres() {
    let names = ["true", "false"].into_iter().cycle();
    let mut log = log_of(
        names
            .take(MAX_COMMAND_RUN_EVENTS as usize + 50)
            .map(command),
    );
    log.emit(discovered("10.10.0.5"));
    assert_eq!(log.all().len(), MAX_COMMAND_RUN_EVENTS as usize + 1);
    assert_eq!(log.all().last(), Some(&discovered("10.10.0.5")));
}

#[test]
fn fusionne_les_repetitions_malgre_les_command_run_intercales_sauf_les_indices() {
    let mut log = EventLog::default();
    for _ in 0..1000 {
        log.emit(command("echo"));
        log.emit(modified("/f"));
    }
    for event in [modified("/g"), modified("/f"), hint(3), hint(3)] {
        log.emit(event);
    }
    // Le deuxième `command_run` suit le premier `file_modified` ; les suivants se répètent.
    let expected = [
        command("echo"),
        modified("/f"),
        command("echo"),
        modified("/g"),
        modified("/f"),
        hint(3),
        hint(3),
    ];
    assert_eq!(log.all(), expected);
}

#[test]
fn deux_requetes_ne_se_repetent_que_si_tout_est_pareil() {
    let request = |host: &str, port, method: &str, path: &str, status| GameEvent::HttpRequest {
        host: host.into(),
        port,
        method: method.into(),
        path: path.into(),
        status,
    };
    let first = request("10.10.0.10", 80, "GET", "/a/long/path", 200);
    assert_eq!(log_of([first.clone(), first.clone()]).all().len(), 1);
    for other in [
        request("10.10.0.11", 80, "GET", "/a/long/path", 200),
        request("10.10.0.10", 81, "GET", "/a/long/path", 200),
        request("10.10.0.10", 80, "PUT", "/a/long/path", 200),
        request("10.10.0.10", 80, "GET", "/a/long/patH", 200),
        request("10.10.0.10", 80, "GET", "/a/long/path", 404),
    ] {
        assert_eq!(log_of([first.clone(), other]).all().len(), 2);
    }
}

#[test]
fn un_evenement_protege_separe_deux_evenements_identiques() {
    let events = [discovered("a"), hint(1), discovered("a")];
    assert_eq!(log_of(events.clone()).all(), events);
}

#[test]
fn plein_a_max_events_sans_jamais_perdre_un_flag_ni_un_indice() {
    let hosts = (1..MAX_EVENTS).map(|i| discovered(format!("h{i}")));
    let mut log = log_of(hosts);
    assert!(!log.is_full());
    log.emit(discovered("dernier"));
    assert!(log.is_full());

    log.emit(discovered("ignoré"));
    let flag = GameEvent::FlagSubmitted { correct: false };
    let kept = [flag.clone(), flag, hint(1)];
    for event in kept.clone() {
        log.emit(event);
    }
    assert_eq!(log.all().len(), MAX_EVENTS as usize + 3);
    assert!(log.all().ends_with(&kept));
}

#[test]
fn chaque_evenement_a_le_json_du_moteur_actuel() {
    let (host, path) = (|| "10.10.0.2".to_owned(), || "/f".to_owned());
    let (user, name) = (|| "recrue".to_owned(), || "ssh".to_owned());
    let cases: Vec<(GameEvent, Value)> = vec![
        (
            command("cat"),
            json!({ "type": "command_run", "name": "cat" }),
        ),
        (
            GameEvent::FileRead {
                host: host(),
                path: path(),
            },
            json!({ "type": "file_read", "host": "10.10.0.2", "path": "/f" }),
        ),
        (
            GameEvent::FileCreated {
                host: host(),
                path: path(),
            },
            json!({ "type": "file_created", "host": "10.10.0.2", "path": "/f" }),
        ),
        (
            modified("/f"),
            json!({ "type": "file_modified", "host": "10.10.0.2", "path": "/f" }),
        ),
        (
            GameEvent::FileDeleted {
                host: host(),
                path: path(),
            },
            json!({ "type": "file_deleted", "host": "10.10.0.2", "path": "/f" }),
        ),
        (
            GameEvent::FileCopied {
                host: host(),
                from: path(),
                to: "/g".into(),
            },
            json!({ "type": "file_copied", "host": "10.10.0.2", "from": "/f", "to": "/g" }),
        ),
        (
            GameEvent::FileMatched {
                host: host(),
                path: path(),
                check: "c".into(),
            },
            json!({ "type": "file_matched", "host": "10.10.0.2", "path": "/f", "check": "c" }),
        ),
        (
            discovered("h"),
            json!({ "type": "host_discovered", "host": "h" }),
        ),
        (
            GameEvent::PingSent {
                host: host(),
                replied: true,
            },
            json!({ "type": "ping_sent", "host": "10.10.0.2", "replied": true }),
        ),
        (
            GameEvent::PortDiscovered {
                host: host(),
                port: 22,
            },
            json!({ "type": "port_discovered", "host": "10.10.0.2", "port": 22 }),
        ),
        (
            GameEvent::HttpRequest {
                host: host(),
                port: 80,
                method: "GET".into(),
                path: "/".into(),
                status: 200,
            },
            json!({ "type": "http_request", "host": "10.10.0.2", "port": 80, "method": "GET", "path": "/", "status": 200 }),
        ),
        (
            GameEvent::LoginSuccess {
                host: host(),
                service: "http".into(),
                user: user(),
                method: None,
            },
            json!({ "type": "login_success", "host": "10.10.0.2", "service": "http", "user": "recrue" }),
        ),
        (
            GameEvent::LoginSuccess {
                host: host(),
                service: name(),
                user: user(),
                method: Some(LoginMethod::PublicKey),
            },
            json!({ "type": "login_success", "host": "10.10.0.2", "service": "ssh", "user": "recrue", "method": "publickey" }),
        ),
        (
            GameEvent::PermChanged {
                host: host(),
                path: path(),
                mode: 0o644,
                owner: user(),
                group: user(),
            },
            json!({ "type": "perm_changed", "host": "10.10.0.2", "path": "/f", "mode": 420, "owner": "recrue", "group": "recrue" }),
        ),
        (
            GameEvent::UserSwitched {
                host: host(),
                from: user(),
                to: "root".into(),
                via: SwitchCommand::Sudo,
            },
            json!({ "type": "user_switched", "host": "10.10.0.2", "from": "recrue", "to": "root", "via": "sudo" }),
        ),
        (
            GameEvent::ProcessKilled {
                host: host(),
                pid: 9,
                command: "x".into(),
                signal: "TERM".into(),
            },
            json!({ "type": "process_killed", "host": "10.10.0.2", "pid": 9, "command": "x", "signal": "TERM" }),
        ),
        (
            GameEvent::ProcessRespawned {
                host: host(),
                pid: 10,
                command: "x".into(),
                user: user(),
            },
            json!({ "type": "process_respawned", "host": "10.10.0.2", "pid": 10, "command": "x", "user": "recrue" }),
        ),
        (
            GameEvent::ServiceChanged {
                host: host(),
                service: name(),
                action: ServiceAction::Killed,
                state: ServiceState::Failed,
            },
            json!({ "type": "service_changed", "host": "10.10.0.2", "service": "ssh", "action": "killed", "state": "failed" }),
        ),
        (
            GameEvent::ScriptRun {
                host: host(),
                path: path(),
                user: user(),
            },
            json!({ "type": "script_run", "host": "10.10.0.2", "path": "/f", "user": "recrue" }),
        ),
        (
            GameEvent::ScriptEnded {
                host: host(),
                path: path(),
                user: user(),
            },
            json!({ "type": "script_ended", "host": "10.10.0.2", "path": "/f", "user": "recrue" }),
        ),
        (
            GameEvent::FlagSubmitted { correct: true },
            json!({ "type": "flag_submitted", "correct": true }),
        ),
        (
            hint(2),
            json!({ "type": "hint_used", "objectiveId": "o", "level": 2 }),
        ),
    ];
    for (event, expected) in cases {
        assert_eq!(serde_json::to_value(&event).unwrap(), expected);
    }
}
