//! Programmes qui lisent les lignes tapées : mots de passe de `su` et `sudo`, Ctrl+C.

use super::*;
use crate::commands::CommandContext;
use crate::shell::{ExecOutput, Mode, Reply};

fn log_in(run: &mut MissionRun) {
    run.execute("sudo -s").unwrap();
    run.execute("recrue").unwrap();
}

/// Ce qu'une partie rechargée doit retrouver.
fn summary(run: &MissionRun) -> Value {
    let hosts = run.world().hosts();
    let processes: Vec<String> = hosts
        .flat_map(|(_, host)| host.processes().list().iter())
        .map(|process| format!("{process:?}"))
        .collect();
    json!([
        run.prompt(),
        run.is_input_masked(),
        run.events(),
        run.actions(),
        run.history(),
        run.transcript(),
        processes
    ])
}

#[test]
fn un_mot_de_passe_n_est_garde_que_dans_le_journal() {
    let mut run = new_run();
    run.execute("sudo whoami").unwrap();
    for password in ["Fauxx-1", "", "recrue"] {
        let output = run.execute(password).unwrap();
        assert_eq!(output.is_masked(), password != "recrue");
    }
    run.execute("su").unwrap();
    run.execute("Fauxx-2").unwrap();
    assert_eq!(run.history(), ["sudo whoami", "su"]);
    let lines: Vec<(&str, &str)> = run
        .transcript()
        .iter()
        .map(|entry| (entry.prompt(), entry.line()))
        .collect();
    let prompt = "[sudo] password for recrue: ";
    let expected = [
        ("recrue@kali:~$ ", "sudo whoami"),
        (prompt, ""),
        (prompt, ""),
        (prompt, ""),
        ("recrue@kali:~$ ", "su"),
        ("Password: ", ""),
    ];
    assert_eq!(lines, expected);
    for shown in [
        json!(run.transcript()),
        json!(run.events()),
        json!(run.history()),
    ] {
        assert!(!shown.to_string().contains("Fauxx"), "{shown}");
    }
    let line = |line: &str| json!({ "type": "cmd", "line": line });
    let journal = ["sudo whoami", "Fauxx-1", "", "recrue", "su", "Fauxx-2"];
    assert_eq!(json!(run.actions()), json!(journal.map(line)));
    assert_eq!(summary(&restore(run.actions().to_vec())), summary(&run));
    // Six actions, le mot de passe vide compris.
    assert_eq!(second_shown(&mut run), "07");
}

#[test]
fn ctrl_c_arrete_le_programme_qui_lit_les_lignes() {
    let mut run = new_run();
    run.execute("false").unwrap();
    run.execute("su").unwrap();
    let output = run.interrupt();
    assert_eq!((output.exit_code(), output.is_masked()), (130, false));
    let last = run.transcript().last().unwrap();
    assert_eq!((last.prompt(), last.line()), ("Password: ", "^C"));
    assert_eq!(run.execute("echo $?").unwrap().stdout(), "0\n");
    // Rien à arrêter : ni action, ni ligne affichée.
    let before = summary(&run);
    assert_eq!(json!(run.interrupt()), json!(ExecOutput::empty()));
    assert_eq!(summary(&run), before);
    let types: Vec<Value> = run
        .actions()
        .iter()
        .map(|a| json!(a)["type"].clone())
        .collect();
    assert_eq!(types, ["cmd", "cmd", "interrupt", "cmd"]);
    assert_eq!(summary(&restore(run.actions().to_vec())), before);
}

/// Une partie rechargée pendant une saisie, dans un autre shell ou après une ligne arrêtée est la même.
#[test]
fn une_partie_rechargee_retrouve_ses_shells_et_sa_saisie() {
    let mut run = new_run();
    log_in(&mut run);
    run.execute("X=1; cd /tmp; echo a > f").unwrap();
    for line in [
        "sudo -u recrue sudo id",
        "Fauxx",
        "recrue",
        "for i in 1 2; do for j in {1..999}; do echo $i >> f; done; done",
        "su recrue",
        "cat f $(kill -9 $$; echo b) > g",
        "exit 3",
        "echo $? $$; ps -ef | cat",
        "sudo -l",
    ] {
        run.execute(line).unwrap();
        let restored = restore(run.actions().to_vec());
        assert_eq!(summary(&restored), summary(&run), "{line}");
        let shown = |run: &MissionRun| {
            format!(
                "{:?}",
                run.world()
                    .host(run.world().attacker())
                    .files()
                    .read("/tmp/f", &crate::vfs::Credentials::root())
            )
        };
        assert_eq!(shown(&restored), shown(&run), "{line}");
    }
}

/// Répète les lignes, jusqu'à « fin » ; le premier Ctrl+C ne l'arrête pas, il rend la saisie visible.
#[derive(Clone)]
struct Echo {
    is_masked: bool,
}

impl Mode for Echo {
    fn prompt(&self) -> String {
        "écho> ".to_owned()
    }

    fn is_masked(&self) -> bool {
        self.is_masked
    }

    fn copy(&self) -> Box<dyn Mode> {
        Box::new(self.clone())
    }

    fn handle(
        self: Box<Self>,
        line: &str,
        _context: &mut CommandContext<'_>,
    ) -> Result<Reply, Interruption> {
        let result = CommandResult::new(format!("[{line}]\n"), "", 7);
        Ok(if line == "fin" {
            Reply::Finished(result)
        } else {
            Reply::Waiting(result, self)
        })
    }

    fn interrupt(self: Box<Self>) -> Option<Box<dyn Mode>> {
        self.is_masked
            .then(|| Box::new(Self { is_masked: false }) as Box<dyn Mode>)
    }
}

#[test]
fn un_programme_recoit_chaque_ligne_jusqu_a_sa_fin() {
    let mut registry = CommandRegistry::with_defaults();
    registry.register(Box::new(FakeCommand {
        name: "perroquet",
        run: |context| {
            context.read_lines(Box::new(Echo { is_masked: true }));
            Ok(CommandResult::success("prêt\n"))
        },
    }));
    let transcript = Transcript::recording();
    let mut run = MissionRun::open(&TEST_MISSION, START_MS, transcript, registry).unwrap();
    let output = run.execute("perroquet").unwrap();
    assert_eq!((output.stdout(), output.is_masked()), ("prêt\n", true));
    assert_eq!(run.prompt(), "écho> ");
    for line in ["ls | grep x", "", "!!"] {
        assert_eq!(run.execute(line).unwrap().stdout(), format!("[{line}]\n"));
    }
    let output = run.interrupt();
    assert_eq!((output.exit_code(), output.is_masked()), (130, false));
    assert_eq!(run.prompt(), "écho> ");
    assert_eq!(run.execute("fin").unwrap().stdout(), "[fin]\n");
    assert_eq!(run.prompt(), "recrue@kali:~$ ");
    assert_eq!(run.execute("echo $?").unwrap().stdout(), "7\n");
    assert_eq!(run.history(), ["perroquet", "echo $?"]);
}
