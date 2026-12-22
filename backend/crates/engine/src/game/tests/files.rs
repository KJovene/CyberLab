//! Scripts du joueur écrits dans `~/scripts` ; tests portés de `missionRun.files.test.ts`.

use serde_json::json;

use super::{new_run, restore};
use crate::events::GameEvent;
use crate::game::{FileWriteOutcome, MissionRun, RunAction, SavedAction};
use crate::testing::START_MS;
use crate::vfs::Credentials;

const VERIF: &str = "#!/bin/bash\nfor h in 10.10.0.10; do echo \"$h ok\"; done\n";
const MAX_BYTES: usize = 100_000;

fn write(path: &str, content: &str) -> SavedAction {
    SavedAction::Known(RunAction::FileWrite {
        path: path.to_owned(),
        content: content.to_owned(),
    })
}

fn command(line: &str) -> SavedAction {
    SavedAction::Known(RunAction::Cmd {
        line: line.to_owned(),
    })
}

/// Seconde de la dernière modification d'un script, depuis le début de la partie.
fn modified_second(run: &MissionRun, path: &str) -> i64 {
    let files = run.world().host(run.world().attacker()).files();
    let path = format!("/home/recrue/scripts/{path}");
    let info = files.stat(&path, &Credentials::root()).unwrap();
    (info.mtime_ms() - START_MS) / 1_000
}

/// Le rejeu du journal donne la même partie, à l'heure près.
fn assert_replays(run: &MissionRun) -> MissionRun {
    let replayed = restore(run.actions().to_vec());
    assert_eq!(replayed.actions(), run.actions());
    assert_eq!(replayed.events(), run.events());
    assert_eq!(
        replayed.world().clock().now_ms(),
        run.world().clock().now_ms()
    );
    replayed
}

#[test]
fn un_script_est_ecrit_avec_ses_dossiers_au_nom_du_joueur() {
    let mut run = new_run();
    let outcome = run.write_file("outils/verif.sh", VERIF);
    assert_eq!(outcome, FileWriteOutcome::Written);
    assert_eq!(run.actions(), [write("outils/verif.sh", VERIF)]);
    assert_eq!(run.script_file("outils/verif.sh"), Some(VERIF));
    assert_eq!(run.script_file("outils"), None);
    assert_eq!(run.script_file("absent.sh"), None);
    let created = |path: &str| GameEvent::FileCreated {
        host: "10.10.0.2".into(),
        path: path.into(),
    };
    assert_eq!(
        run.events(),
        [
            created("/home/recrue/scripts"),
            created("/home/recrue/scripts/outils"),
            created("/home/recrue/scripts/outils/verif.sh"),
        ]
    );
    let files = run.world().host(run.world().attacker()).files();
    let modes = [
        "/home/recrue/scripts/outils",
        "/home/recrue/scripts/outils/verif.sh",
    ]
    .map(|path| {
        files
            .stat(path, &Credentials::root())
            .unwrap()
            .permissions()
    });
    assert_eq!(
        modes.map(|p| (p.owner(), p.mode())),
        [(1000, 0o755), (1000, 0o644)]
    );
    let denied = run.execute("./scripts/outils/verif.sh").unwrap();
    assert!(denied.stderr().ends_with("Permission denied"));
    let output = run.execute("bash scripts/outils/verif.sh").unwrap();
    assert_eq!(output.stdout(), "10.10.0.10 ok\n");
}

#[test]
fn le_meme_contenu_ne_fait_pas_d_action() {
    let mut run = new_run();
    run.write_file("verif.sh", VERIF);
    assert_eq!(
        run.write_file("verif.sh", VERIF),
        FileWriteOutcome::Unchanged
    );
    run.execute("true").unwrap();
    assert_eq!(
        run.write_file("verif.sh", VERIF),
        FileWriteOutcome::Unchanged
    );
    assert_eq!(run.actions(), [write("verif.sh", VERIF), command("true")]);
}

#[test]
fn deux_ecritures_de_suite_n_en_font_qu_une() {
    let mut run = new_run();
    run.execute("echo avant").unwrap();
    for content in ["echo 1\n", "echo 2\n", "echo 3\n"] {
        run.write_file("verif.sh", content);
    }
    assert_eq!(
        run.actions(),
        [command("echo avant"), write("verif.sh", "echo 3\n")]
    );
    assert_eq!(modified_second(&run, "verif.sh"), 2);
    let created = |event: &&GameEvent| matches!(event, GameEvent::FileCreated { .. });
    assert_eq!(run.events().iter().filter(created).count(), 2);
    // Une commande a pu lire l'ancienne version, un autre fichier n'est pas celui-ci : nouvelle action.
    run.execute("bash scripts/verif.sh").unwrap();
    run.write_file("verif.sh", "echo 4\n");
    run.write_file("autre.sh", "echo 5\n");
    run.write_file("verif.sh", "echo 6\n");
    assert_eq!(run.actions().len(), 6);
    let replayed = assert_replays(&run);
    assert_eq!(replayed.script_file("verif.sh"), Some("echo 6\n"));
}

/// Fusionnée, une écriture peut ramener un fichier à son contenu d'avant : le rejeu l'applique quand même, à la même
/// heure.
#[test]
fn le_rejeu_applique_une_ecriture_sans_changement() {
    let mut run = new_run();
    run.write_file("verif.sh", VERIF);
    run.execute("true").unwrap();
    run.write_file("verif.sh", "autre");
    run.write_file("verif.sh", VERIF);
    run.execute("true").unwrap();
    let written = write("verif.sh", VERIF);
    let expected = [written.clone(), command("true"), written, command("true")];
    assert_eq!(run.actions(), expected);
    let replayed = assert_replays(&run);
    for run in [&run, &replayed] {
        assert_eq!(modified_second(run, "verif.sh"), 3);
    }
}

#[test]
fn une_ecriture_refusee_ne_fait_ni_action_ni_effet() {
    let mut run = new_run();
    let invalid = "(CyberLab) nom de script invalide : un fichier .sh de ~/scripts (lettres, chiffres, _ . / -).";
    for path in [
        "../x.sh",
        "/etc/x.sh",
        "a/../b.sh",
        "x.py",
        "x.sh.txt",
        ".sh",
        "a//b.sh",
        "./a.sh",
        "",
    ] {
        let outcome = run.write_file(path, "echo\n");
        assert_eq!(outcome, FileWriteOutcome::Refused(invalid.into()), "{path}");
    }
    let outcome = run.write_file("gros.sh", &"é".repeat(MAX_BYTES / 2 + 1));
    let too_large = "(CyberLab) script trop volumineux pour ta machine (100 Ko au plus).";
    assert_eq!(outcome, FileWriteOutcome::Refused(too_large.into()));
    assert!(run.actions().is_empty() && run.events().is_empty());
    run.execute("echo a > scripts").unwrap();
    let outcome = run.write_file("a.sh", "x");
    let blocked = "(CyberLab) impossible de copier scripts/a.sh dans ta machine : Not a directory";
    assert_eq!(outcome, FileWriteOutcome::Refused(blocked.into()));
    assert_eq!(run.actions().len(), 1);
}

#[test]
fn les_scripts_d_une_partie_pesent_un_megaoctet_au_plus() {
    let mut run = new_run();
    let big = "é".repeat(MAX_BYTES / 2 - 10);
    let outcomes: Vec<FileWriteOutcome> = (0..12)
        .map(|index| {
            let outcome = run.write_file(&format!("f{index}.sh"), &big);
            run.execute("true").unwrap();
            outcome
        })
        .collect();
    let full = "(CyberLab) journal des fichiers de la partie plein : recommence la mission pour repartir de zéro.";
    let (written, others) = outcomes.split_at(9);
    assert!(
        written
            .iter()
            .all(|outcome| *outcome == FileWriteOutcome::Written)
    );
    let is_full = |outcome: &FileWriteOutcome| *outcome == FileWriteOutcome::Refused(full.into());
    assert!(others.iter().all(is_full));
    let bytes = |run: &MissionRun| -> usize {
        let writes = run
            .actions()
            .iter()
            .filter(|a| json!(a)["type"] == "file-write");
        writes
            .map(|action| json!(action).to_string().len() + 1)
            .sum()
    };
    assert!(bytes(&run) <= 1_000_000);
    // Le total est le même après un rejeu, et une écriture qui en remplace une autre ne compte qu'une fois.
    let left = 1_000_000 - bytes(&run);
    let overhead = json!(write("z.sh", "")).to_string().len() + 1;
    let replayed = restore(run.actions().to_vec());
    for mut run in [run, replayed] {
        assert!(is_full(
            &run.write_file("z.sh", &"z".repeat(left - overhead + 1))
        ));
        for fill in ["y", "z"] {
            let outcome = run.write_file("z.sh", &fill.repeat(left - overhead));
            assert_eq!(outcome, FileWriteOutcome::Written);
        }
        assert_eq!(bytes(&run), 1_000_000);
    }
}

#[test]
fn le_rejeu_ecarte_une_ecriture_invalide_et_garde_une_action_mal_formee() {
    let malformed = SavedAction::from(json!({ "type": "file-write", "path": 3, "content": "x" }));
    let big = "x".repeat(MAX_BYTES + 1);
    let run = restore(vec![
        write("../evil.sh", "x"),
        write("/home/recrue/x.sh", "x"),
        write("ok.py", "x"),
        write("big.sh", &big),
        write("ok.sh", "echo ok\n"),
        malformed.clone(),
    ]);
    assert_eq!(run.actions(), [write("ok.sh", "echo ok\n"), malformed]);
    assert_eq!(run.script_file("ok.sh"), Some("echo ok\n"));
    assert_eq!(modified_second(&run, "ok.sh"), 1);
}

#[test]
fn le_resultat_a_la_forme_json_du_moteur_typescript() {
    for (outcome, expected) in [
        (
            FileWriteOutcome::Written,
            json!({ "ok": true, "changed": true }),
        ),
        (
            FileWriteOutcome::Unchanged,
            json!({ "ok": true, "changed": false }),
        ),
        (
            FileWriteOutcome::Refused("non".into()),
            json!({ "ok": false, "message": "non" }),
        ),
    ] {
        assert_eq!(json!(outcome), expected);
    }
}
