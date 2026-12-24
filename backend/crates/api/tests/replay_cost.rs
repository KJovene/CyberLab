//! Une ligne que le navigateur accepte ne rend jamais la partie impossible à enregistrer : le serveur la rejoue dans le
//! temps qu'il s'accorde. Les deux parties essayées réservent et rendent sans cesse de grands textes. Avec l'allocateur
//! de glibc, qui les rend au système à chaque fois, elles étaient refusées.

#![allow(clippy::panic, clippy::unwrap_used)]

use std::time::Duration;

// Apporte l'allocateur du serveur, le même que dans le programme.
use cyberlab_api as _;
use cyberlab_application::domain::Timestamp;
use cyberlab_application::ports::ReplayInput;
use cyberlab_engine::game::{RunAction, SavedAction};
use cyberlab_engine::limits::Budget;
use cyberlab_infrastructure::{ThreadReplays, replay};
use cyberlab_missions::registry;
use rustix::time::{ClockId, clock_gettime};

const SOLUTION: [&str; 5] = [
    "cat mission.txt",
    "nmap 10.10.0.10",
    "curl http://10.10.0.10/",
    r#"curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login"#,
    "submit CYBERLAB{premier_contact_reussi}",
];

/// Temps de processeur du fil, noyau compris. Le serveur, lui, compte à l'horloge : ici, elle avancerait aussi pendant
/// que d'autres programmes tournent, et le test échouerait sur un ordinateur occupé.
struct ProcessorTime {
    start: Duration,
    limit: Duration,
}

impl ProcessorTime {
    fn new(limit: Duration) -> Self {
        Self {
            start: Self::now(),
            limit,
        }
    }

    fn now() -> Duration {
        clock_gettime(ClockId::ThreadCPUTime).try_into().unwrap()
    }

    fn elapsed(&self) -> Duration {
        Self::now() - self.start
    }
}

impl Budget for ProcessorTime {
    fn exhausted(&self) -> bool {
        self.elapsed() > self.limit
    }
}

fn typed(line: impl Into<String>) -> SavedAction {
    SavedAction::Known(RunAction::Cmd { line: line.into() })
}

/// Rejoue ces actions, puis la solution de la mission.
fn assert_is_accepted(mut actions: Vec<SavedAction>) {
    actions.extend(SOLUTION.map(typed));
    let input = ReplayInput {
        mission_id: "initiation".to_owned(),
        started_at: Timestamp::from_ms(1_796_736_720_000),
        actions,
    };
    let budget = ProcessorTime::new(ThreadReplays::TIME_LIMIT);
    let outcome = replay(registry(), input, &budget);
    let outcome = outcome.unwrap_or_else(|error| panic!("{error:?} après {:?}", budget.elapsed()));
    let score = outcome.score;
    assert_eq!((score.done, score.captured), (5, true));
}

#[test]
fn neuf_mille_echo_d_un_long_texte() {
    let echoes = [r#"echo -e "$N" >/dev/null"#; 9].join("; ");
    assert_is_accepted(vec![
        typed("N=0; for i in {1..19}; do N=$N$N; done"),
        typed(format!("for i in {{1..1000}}; do {echoes}; done")),
    ]);
}

#[test]
fn un_long_message_cite_par_un_script_au_long_nom() {
    let quotes = "bash -c 'cat \"$X\"' \"$Z\" 2> e\n".repeat(15);
    assert_is_accepted(vec![
        typed(r"X=$'\nbash: '; for i in {1..17}; do X=$X$X; done; export X"),
        typed("Z=$(printf '%04000d' 0); export Z"),
        SavedAction::Known(RunAction::FileWrite {
            path: "f.sh".to_owned(),
            content: format!("for i in {{1..1000}}; do\n{quotes}done\n"),
        }),
        typed("bash scripts/f.sh"),
    ]);
}
