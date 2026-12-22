use super::output::Screen;
use crate::events::{EventLog, FULL_LOG_MESSAGE, GameEvent};
use crate::testing::Terminal;

#[test]
fn une_ligne_blanche_ne_fait_rien() {
    let mut terminal = Terminal::new();
    let output = terminal.run(" \t ");
    assert_eq!(
        (output.stdout(), output.stderr(), output.exit_code()),
        ("", "", 0)
    );
    assert_eq!(terminal.events(), []);
}

#[test]
fn une_commande_inconnue_est_notee_avec_le_message_de_bash() {
    let mut terminal = Terminal::new();
    let message = "bash: nmpa: command not found\n(CyberLab) Tape « help » pour voir les commandes disponibles.";
    assert_eq!(terminal.fail("nmpa x"), (message.to_owned(), 127));
    let event = GameEvent::CommandRun {
        name: "nmpa".into(),
    };
    assert_eq!(terminal.events(), [event]);
}

#[test]
fn une_commande_pas_encore_portee_arrete_toute_la_ligne() {
    let mut terminal = Terminal::new();
    for (line, what) in [
        ("echo a; ls; echo b", "la commande « ls »"),
        ("echo a | ls | cat", "la commande « ls »"),
        ("echo $(echo $(ls))", "la commande « ls »"),
        ("for i in 1; do /usr/bin/ls; done", "la commande « ls »"),
        ("bash -c 'echo a; ls'", "la commande « ls »"),
    ] {
        let output = terminal.run(line);
        let message = format!("(CyberLab) pas encore porté : {what}");
        assert_eq!(
            output.stderr().lines().last(),
            Some(message.as_str()),
            "{line}"
        );
        assert_eq!(output.exit_code(), 1, "{line}");
    }
    assert_eq!(terminal.print("echo a; ls 2>/dev/null; echo b"), "a\n");
}

#[test]
fn une_commande_a_4096_mots_au_plus() {
    let mut terminal = Terminal::new();
    let line = |words: usize| format!("nmpa{}", " a".repeat(words - 1));
    let refused = terminal.run(&line(4097));
    let message = "bash: (CyberLab) nombre de mots d'une commande limité à 4096";
    assert_eq!((refused.stderr(), refused.exit_code()), (message, 1));
    assert_eq!(terminal.events(), []);
    assert_eq!(terminal.run(&line(4096)).exit_code(), 127);
}

mod full_log {
    use super::*;

    /// Ajoute des événements jusqu'à ce qu'il ne reste que `room` places.
    fn fill(log: &mut EventLog, room: usize) {
        let mut count = 0_u32;
        while !log.is_full() {
            count += 1;
            log.emit(GameEvent::HostDiscovered {
                host: count.to_string(),
            });
        }
        let kept = log.all().len() - room;
        let mut shorter = EventLog::default();
        for event in &log.all()[..kept] {
            shorter.emit(event.clone());
        }
        *log = shorter;
    }

    #[test]
    fn seules_les_commandes_du_jeu_restent_acceptees() {
        let mut terminal = Terminal::new();
        fill(terminal.events_mut(), 0);
        for line in [
            "cat mission.txt",
            "ls",
            "cat 'a",
            "'submit' x",
            "submit '$x'",
            "submit x; true",
        ] {
            assert_eq!(
                terminal.fail(line),
                (FULL_LOG_MESSAGE.to_owned(), 1),
                "{line}"
            );
        }
        assert!(terminal.print("hint").starts_with("[Indice 1/3"));
        assert_eq!(terminal.run("submit CYBERLAB{test}").exit_code(), 0);
        let captured = GameEvent::FlagSubmitted { correct: true };
        assert_eq!(terminal.events().last(), Some(&captured));
    }

    #[test]
    fn la_ligne_qui_remplit_le_journal_s_arrete_apres_la_commande() {
        let mut terminal = Terminal::new();
        fill(terminal.events_mut(), 1);
        let output = terminal.run("cat mission.txt; echo jamais");
        let shown = (output.stdout(), output.stderr(), output.exit_code());
        assert_eq!(shown, ("Bienvenue", FULL_LOG_MESSAGE, 1));
    }

    /// Le mot de passe attendu reste demandé ; seule une réponse vide est encore lue.
    #[test]
    fn une_saisie_ouverte_refuse_les_lignes_non_vides() {
        let mut terminal = Terminal::new();
        terminal.run("su");
        fill(terminal.events_mut(), 0);
        let refused = terminal.run("x");
        assert_eq!(
            (refused.stderr(), refused.exit_code()),
            (FULL_LOG_MESSAGE, 1)
        );
        assert!(!refused.is_masked(), "comme la référence");
        assert_eq!(terminal.prompt(), "Password: ");
        let failed = "su: Authentication failure".to_owned();
        assert_eq!(terminal.fail(""), (failed, 1));
        assert_eq!(terminal.prompt(), "recrue@kali:~$ ");
    }
}

mod output {
    use serde_json::json;

    use super::*;

    #[test]
    fn les_morceaux_gardent_l_ordre_d_affichage() {
        let mut screen = Screen::default();
        screen.print_error("e1");
        screen.print("");
        screen.print("s1\n");
        screen.print("s2");
        screen.print_error("e2\n");
        screen.print_error("e3");
        let expected = json!({
            "stdout": "s1\ns2",
            "stderr": "e1\ne2\ne3",
            "exitCode": 1,
            "clear": false,
            "chunks": [
                { "stream": "stderr", "text": "e1" },
                { "stream": "stdout", "text": "s1\ns2" },
                { "stream": "stderr", "text": "e2\ne3" },
            ],
        });
        assert_eq!(json!(screen.into_output(1)), expected);
    }

    #[test]
    fn une_sortie_demesuree_est_coupee_entre_deux_caracteres() {
        let mut screen = Screen::default();
        screen.print(&"🔑".repeat(1024 * 1024 - 1));
        screen.print("🔑🔑");
        screen.print("perdu");
        let output = screen.into_output(0);
        let kept = output
            .stdout()
            .strip_suffix("\n(CyberLab) sortie tronquée à 1 Mio\n");
        assert_eq!(kept.map(|text| text.chars().count()), Some(1024 * 1024));
    }

    #[test]
    fn les_erreurs_sont_bornees_pour_toute_la_ligne() {
        let mut screen = Screen::default();
        for _ in 0..3 {
            screen.print_error(&"e".repeat(1024 * 1024 - 10));
        }
        let output = screen.into_output(1);
        assert!(
            output
                .stderr()
                .ends_with("e\n(CyberLab) sortie tronquée à 1 Mio")
        );
        assert!(output.stderr().chars().count() < 1024 * 1024 + 100);
    }

    #[test]
    fn une_ligne_rappelee_s_affiche_avant_la_sortie() {
        let mut screen = Screen::default();
        screen.print("b\n");
        let output = json!(screen.into_output(0).after_recalled_line("echo b"));
        let chunks = json!([
            { "stream": "stderr", "text": "echo b" },
            { "stream": "stdout", "text": "b\n" },
        ]);
        assert_eq!(
            (&output["stderr"], &output["chunks"]),
            (&json!("echo b"), &chunks)
        );
    }
}
