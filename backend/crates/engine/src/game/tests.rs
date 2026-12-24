use serde_json::{Value, json};

use super::*;
use crate::commands::{CommandRegistry, CommandResult};
use crate::events::GameEvent;
use crate::limits::{Interruption, Unlimited};
use crate::testing::{Countdown, FakeCommand, START_MS, TEST_MISSION};

mod cancellation;
mod files;
mod programs;

const FLAG_LINE: &str = "submit CYBERLAB{test}";

fn new_run() -> MissionRun {
    MissionRun::new(&TEST_MISSION, START_MS).unwrap()
}

fn restore(actions: Vec<SavedAction>) -> MissionRun {
    let transcript = Transcript::recording();
    MissionRun::restore(&TEST_MISSION, START_MS, actions, transcript, &Unlimited).unwrap()
}

fn saved(actions: Value) -> Vec<SavedAction> {
    serde_json::from_value(actions).unwrap()
}

/// Heure affichée par le serveur web : la seconde de l'action en cours.
fn second_shown(run: &mut MissionRun) -> String {
    let output = run.execute("curl -I 10.10.0.10").unwrap();
    let (_, date) = output.stdout().split_once("13:32:").unwrap();
    date[..2].to_owned()
}

mod objectives {
    use super::*;

    #[test]
    fn le_premier_objectif_non_fait_est_l_objectif_en_cours() {
        let mut run = new_run();
        let summary = |run: &MissionRun| -> Vec<(bool, bool)> {
            let objectives = run.state().objectives.into_iter();
            objectives.map(|o| (o.done, o.current)).collect()
        };
        assert_eq!(summary(&run), [(false, true), (false, false)]);
        run.execute("nmap 10.10.0.10").unwrap();
        assert_eq!(summary(&run), [(true, false), (false, true)]);
        run.execute(FLAG_LINE).unwrap();
        assert_eq!(summary(&run), [(true, false), (true, false)]);
    }

    #[test]
    fn l_etat_a_la_forme_json_attendue_par_l_interface() {
        let mut run = new_run();
        run.request_hint();
        let expected = json!({
            "phase": "attack",
            "done": 0,
            "total": 2,
            "objectives": [
                { "id": "scan", "label": "scanner", "guide": "Utilise nmap.", "done": false, "current": true },
                { "id": "flag", "label": "flag", "done": false, "current": false },
            ],
            "paths": [],
            "hintsUsed": 1,
            "xp": 0,
        });
        assert_eq!(json!(run.state()), expected);
        run.execute(FLAG_LINE).unwrap();
        let state = run.state();
        assert_eq!(
            (state.phase, state.paths, state.xp),
            (Phase::Captured, vec!["p1"], 9)
        );
    }

    #[test]
    fn les_indices_vont_de_1_a_3_puis_se_repetent() {
        let mut run = new_run();
        let hints: Vec<(u8, &str)> = (0..4)
            .filter_map(|_| run.request_hint())
            .map(|hint| (hint.level(), hint.text()))
            .collect();
        assert_eq!(hints, [(1, "h1"), (2, "h2"), (3, "h3"), (3, "h3")]);
        assert_eq!(run.state().hints_used, 4);
    }

    #[test]
    fn un_flag_est_juge_sans_les_blancs_qui_l_entourent() {
        let mut run = new_run();
        assert_eq!(run.execute("submit CYBERLAB{faux}").unwrap().exit_code(), 1);
        assert_eq!(run.state().phase, Phase::Attack);
        let output = run.execute("submit \"\u{feff} CYBERLAB{test}  \"").unwrap();
        assert_eq!(output.stdout(), "[+] Flag valide ! Mission accomplie.");
        assert_eq!(run.state().phase, Phase::Captured);
    }
}

mod journal {
    use super::*;

    #[test]
    fn garde_les_lignes_et_les_indices_mais_pas_ce_qui_n_a_rien_fait() {
        let mut run = new_run();
        run.execute("").unwrap();
        run.execute("\u{a0}").unwrap();
        run.execute("cat mission.txt | cat").unwrap();
        run.request_hint();
        run.execute("nmap 10.10.0.10").unwrap();
        run.execute(FLAG_LINE).unwrap();
        assert_eq!(run.request_hint(), None);
        let expected = json!([
            { "type": "cmd", "line": "cat mission.txt | cat" },
            { "type": "hint" },
            { "type": "cmd", "line": "nmap 10.10.0.10" },
            { "type": "cmd", "line": FLAG_LINE },
        ]);
        assert_eq!(json!(run.actions()), expected);
        assert_eq!(run.transcript().len(), 3);
        assert_eq!(run.transcript()[0].prompt(), "recrue@kali:~$ ");
    }

    #[test]
    fn une_action_inconnue_mal_formee_ou_pas_portee_reste_a_sa_place_sans_effet() {
        let actions = json!([
            { "type": "cmd", "line": "cat mission.txt" },
            { "type": "note-future", "poids": 1.3399999999999999, "n": [1, null, { "": "é" }], "__proto__": 1 },
            { "type": "cmd", "line": 42 },
            { "type": "script", "lang": "ruby" },
            { "type": "script", "lang": "js", "file": "a.js", "calls": [{ "kind": "dns", "host": "a" }],
              "stdout": "", "stderr": "", "exitCode": 0 },
            { "type": "file-write", "path": 3, "content": "echo" },
            { "type": "fix-edit", "host": "10.10.0.10", "path": "/a", "content": "" },
            { "type": "fix-check" },
            { "type": "fix-reveal" },
            { "type": "cmd", "line": "nmap 10.10.0.10" },
        ]);
        let run = restore(saved(actions.clone()));
        assert_eq!(json!(run.actions()), actions);
        let only_lines = restore(saved(json!([actions[0], actions[9]])));
        assert_eq!(run.events(), only_lines.events());
    }

    #[test]
    fn un_decimal_survit_a_une_sauvegarde() {
        let text = r#"[{"poids":1.3399999999999999,"type":"note-future"}]"#;
        let actions: Vec<SavedAction> = serde_json::from_str(text).unwrap();
        let run = restore(actions);
        assert_eq!(serde_json::to_string(run.actions()).unwrap(), text);
    }

    #[test]
    fn restaurer_le_journal_redonne_la_meme_partie() {
        let mut run = new_run();
        for line in ["cat mission.txt", "nmpa", "ls", "nmap 10.10.0.10"] {
            run.execute(line).unwrap();
        }
        run.request_hint();
        run.execute(FLAG_LINE).unwrap();
        let restored = restore(run.actions().to_vec());
        assert_eq!(restored.state(), run.state());
        assert_eq!(restored.events(), run.events());
        assert_eq!(restored.actions(), run.actions());
        assert_eq!(restored.transcript(), run.transcript());
    }
}

#[test]
fn la_liste_des_types_est_celle_des_variantes() {
    // `serde` cite toutes les variantes quand il n'en reconnaît aucune.
    let error = serde_json::from_value::<RunAction>(json!({ "type": "" })).unwrap_err();
    let expected = RunAction::TYPES.map(|name| format!("`{name}`")).join(", ");
    let message = format!("unknown variant ``, expected one of {expected}");
    assert_eq!(error.to_string(), message);
}

mod clock {
    use super::*;

    #[test]
    fn chaque_action_avance_l_heure_d_une_seconde_sauf_celles_sans_effet() {
        let mut run = new_run();
        assert_eq!(second_shown(&mut run), "01");
        run.execute("  ").unwrap();
        assert_eq!(run.interrupt().exit_code(), 0);
        assert_eq!(second_shown(&mut run), "02");
        run.request_hint();
        run.execute("ls").unwrap();
        assert_eq!(second_shown(&mut run), "05");
        run.execute("nmap 10.10.0.10").unwrap();
        run.execute(FLAG_LINE).unwrap();
        run.request_hint();
        assert_eq!(second_shown(&mut run), "08");
    }

    #[test]
    fn une_action_conservee_avance_l_heure_sauf_une_correction_modifiee() {
        for (action, second) in [
            (json!({ "type": "note-future" }), "02"),
            (json!({ "type": "cmd" }), "02"),
            // Sans programme à arrêter, un Ctrl+C n'est pas une action.
            (json!({ "type": "interrupt" }), "01"),
            (
                json!({ "type": "file-write", "path": "a.sh", "content": "" }),
                "02",
            ),
            (json!({ "type": "fix-check" }), "02"),
            (
                json!({ "type": "fix-edit", "host": "h", "path": "p", "content": "" }),
                "01",
            ),
            (json!({ "type": "fix-edit" }), "01"),
        ] {
            let mut run = restore(saved(json!([action])));
            assert_eq!(second_shown(&mut run), second, "{action}");
        }
    }
}

mod replay {
    use super::*;

    const INTERRUPTED: ReplayError = ReplayError::Interrupted(Interruption::Budget);

    fn replay_with(checks: u32, actions: Value) -> Result<MissionRun, ReplayError> {
        let budget = Countdown::new(checks);
        let transcript = Transcript::disabled();
        MissionRun::restore(&TEST_MISSION, START_MS, saved(actions), transcript, &budget)
    }

    #[test]
    fn un_budget_epuise_arrete_le_rejeu_entre_deux_actions() {
        let hints = json!([{ "type": "hint" }, { "type": "hint" }]);
        let stopped = replay_with(1, hints.clone()).err();
        assert_eq!(stopped, Some(INTERRUPTED));
        assert_eq!(INTERRUPTED.to_string(), "Budget de rejeu dépassé.");
        assert_eq!(replay_with(2, hints).unwrap().state().hints_used, 2);
    }

    #[test]
    fn un_budget_epuise_pendant_la_seule_ligne_arrete_le_rejeu() {
        let line = json!([{ "type": "cmd", "line": "cat mission.txt w.txt" }]);
        // Avant l'action, à chaque fichier, puis à la fin de la ligne.
        for checks in 0..4 {
            let stopped = replay_with(checks, line.clone()).err();
            assert_eq!(stopped, Some(INTERRUPTED), "{checks}");
        }
        assert!(replay_with(4, line).is_ok());
    }

    /// Sans le budget, cette ligne ne finirait jamais.
    #[test]
    fn une_commande_sans_fin_est_interrompue_et_le_rejeu_le_signale() {
        let mut registry = CommandRegistry::with_defaults();
        registry.register(Box::new(FakeCommand {
            name: "boucle",
            run: |context| {
                loop {
                    context.check_budget()?;
                }
            },
        }));
        let transcript = Transcript::recording();
        let mut run = MissionRun::open(&TEST_MISSION, START_MS, transcript, registry).unwrap();
        let actions = saved(json!([
            { "type": "cmd", "line": "cat mission.txt" },
            { "type": "cmd", "line": "boucle" },
            { "type": "hint" },
        ]));
        let budget = Countdown::new(1_000);
        assert_eq!(run.replay(actions, &budget), Err(Interruption::Budget));
        assert_eq!((run.actions().len(), run.transcript().len()), (1, 1));
        assert_eq!(run.state().hints_used, 0);
    }

    #[test]
    fn en_jeu_aucune_verification_n_interrompt_une_ligne() {
        let mut registry = CommandRegistry::with_defaults();
        registry.register(Box::new(FakeCommand {
            name: "longue",
            run: |context| {
                for _ in 0..100_000 {
                    context.check_budget()?;
                }
                Ok(CommandResult::success("fini"))
            },
        }));
        let transcript = Transcript::recording();
        let mut run = MissionRun::open(&TEST_MISSION, START_MS, transcript, registry).unwrap();
        assert_eq!(run.execute("longue").unwrap().stdout(), "fini");
        assert_eq!(run.actions().len(), 1);
    }

    #[test]
    fn une_verification_ne_garde_pas_les_sorties() {
        let actions = saved(json!([{ "type": "cmd", "line": "cat mission.txt" }]));
        let transcript = Transcript::disabled();
        let run =
            MissionRun::restore(&TEST_MISSION, START_MS, actions, transcript, &Unlimited).unwrap();
        assert_eq!(run.transcript(), []);
        assert_eq!(run.events().len(), 2);
    }

    #[test]
    fn seules_les_dernieres_lignes_sont_gardees() {
        let mut run = new_run();
        for i in 0..2001 {
            run.execute(&format!("submit {i}")).unwrap();
        }
        assert_eq!(run.transcript().len(), 2000);
        assert_eq!(run.transcript()[0].line(), "submit 1");
        let flags = |event: &&GameEvent| matches!(event, GameEvent::FlagSubmitted { .. });
        assert_eq!(run.events().iter().filter(flags).count(), 2001);
    }
}

mod scoring {
    use super::*;

    /// 100 XP, deux chemins, deux renforcements.
    fn rules() -> ScoringRules {
        ScoringRules::new(100, vec!["a", "b"], 2)
    }

    fn captured(hints: u32, paths: &[&str], fix: Option<FixProgress>) -> CapturedRun {
        let paths = paths.iter().map(|path| (*path).to_owned()).collect();
        CapturedRun::new(hints, paths, fix)
    }

    fn progress(best: u32, paths: &[&str], fix: Option<FixProgress>) -> MissionProgress {
        let paths = paths.iter().map(|path| (*path).to_owned()).collect();
        MissionProgress::new(best, paths, fix)
    }

    #[test]
    fn dix_pour_cent_de_moins_par_indice_jamais_sous_la_moitie() {
        for (hints, xp) in [(0, 100), (3, 70), (5, 50), (9, 50), (2000, 50)] {
            let run = rules().merge(None, &captured(hints, &[], None));
            assert_eq!(rules().xp(&run), xp, "{hints}");
        }
    }

    #[test]
    fn un_quart_de_plus_par_chemin_supplementaire_encore_defini() {
        let three = ScoringRules::new(100, vec!["a", "b", "c"], 0);
        assert_eq!(three.xp(&progress(70, &["a", "b", "c"], None)), 120);
        assert_eq!(three.xp(&progress(70, &[], None)), 70);
        assert_eq!(three.xp(&progress(70, &["a"], None)), 70);
        assert_eq!(rules().xp(&progress(90, &["a", "retire", "b"], None)), 115);
    }

    #[test]
    fn la_correction_et_ses_renforcements_ajoutent_un_bonus() {
        let xp = |revealed, hardening| {
            let fix = Some(FixProgress::new(revealed, hardening));
            rules().xp(&progress(100, &["a"], fix))
        };
        assert_eq!(xp(false, 0), 150);
        assert_eq!(xp(true, 0), 125);
        assert_eq!(xp(false, 2), 170);
        assert_eq!(xp(true, 1), 135);
        assert_eq!(
            xp(false, 5),
            170,
            "renforcements bornés à ceux de la mission"
        );
        // 37,5 arrondi à 38, et 15 par renforcement.
        let rules = ScoringRules::new(150, vec!["a"], 1);
        let fix = Some(FixProgress::new(true, 1));
        assert_eq!(rules.xp(&progress(150, &["a"], fix)), 150 + 38 + 15);
    }

    #[test]
    fn la_progression_garde_le_meilleur_de_chaque_partie() {
        let first = rules().merge(None, &captured(2, &["a"], None));
        assert_eq!(first, progress(80, &["a"], None));
        let fixed = Some(FixProgress::new(true, 1));
        let second = rules().merge(Some(&first), &captured(5, &["b", "a"], fixed));
        assert_eq!(second, progress(80, &["a", "b"], fixed));
        // Validation sans avoir vu la référence : elle remplace l'autre ; meilleur nombre de renforcements.
        let clean = Some(FixProgress::new(false, 0));
        let third = rules().merge(Some(&second), &captured(0, &[], clean));
        let best = Some(FixProgress::new(false, 1));
        assert_eq!(third, progress(100, &["a", "b"], best));
        assert_eq!(rules().merge(Some(&third), &captured(0, &[], None)), third);
    }
}
