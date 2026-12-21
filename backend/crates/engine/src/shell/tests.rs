use super::error::{LineError, Unported};
use super::history::recalls_history;
use super::lexer::split_words;
use super::output::Screen;
use crate::events::{EventLog, FULL_LOG_MESSAGE, GameEvent};
use crate::testing::Terminal;

fn words(line: &str) -> Vec<String> {
    let words = split_words(line).unwrap();
    words.into_iter().map(|word| word.text).collect()
}

mod splitting {
    use super::*;

    #[test]
    fn mots_guillemets_et_echappements() {
        assert_eq!(words("  cat \t a  "), ["cat", "a"]);
        assert_eq!(words(r#"c'a't "a b"'c'd "" ''"#), ["cat", "a bcd", "", ""]);
        assert_eq!(
            words(r#"a\ b "a\"b\\\$\`" "a\nb" 'a\'"#),
            ["a b", "a\"b\\$`", "a\\nb", "a\\"]
        );
        assert_eq!(words(r"\é\🔑 fin\"), ["é🔑", "fin\\"]);
        assert_eq!(words("a\u{a0}b \u{2003}"), ["a\u{a0}b", "\u{2003}"]);
    }

    #[test]
    fn un_mot_garde_sa_forme_ecrite() {
        let raw = |line| split_words(line).unwrap()[0].raw.to_owned();
        assert_eq!(raw(r#" su"bm"it\ x y"#), r#"su"bm"it\ x"#);
    }

    #[test]
    fn un_dollar_ou_une_accolade_seuls_sont_de_simples_caracteres() {
        assert_eq!(words(r#"a$ $é "a$" $="#), ["a$", "$é", "a$", "$="]);
        assert_eq!(
            words("FLAG{a.b} {} {a}b,c a,b..c"),
            ["FLAG{a.b}", "{}", "{a}b,c", "a,b..c"]
        );
        assert_eq!(words(r#"{a","b} {a\,b}"#), ["{a,b}", "{a,b}"]);
    }

    #[test]
    fn un_guillemet_ouvert_donne_l_erreur_de_bash() {
        for (line, quote) in [("cat \"a", '"'), ("cat 'a", '\''), ("a \"b\\\"", '"')] {
            assert_eq!(
                split_words(line),
                Err(LineError::UnclosedQuote(quote)),
                "{line}"
            );
        }
    }
}

mod unported {
    use super::*;

    /// Chaque forme que ce moteur refuse, avec le nom qu'il lui donne.
    #[test]
    fn chaque_forme_est_refusee_par_son_nom_sans_evenement() {
        let mut terminal = Terminal::new();
        for (what, lines) in [
            ("les tubes (|)", &["cat a | cat", "cat a|&cat"][..]),
            (
                "les listes de commandes (;, &&, ||)",
                &["cat a; cat b", "cat a;;", "cat a && cat b", "cat a||cat b"],
            ),
            ("les tâches de fond (&)", &["cat a &"]),
            ("les sous-shells ( … )", &["(cat a)", "cat a)"]),
            (
                "les redirections (<, >)",
                &[
                    "cat > f",
                    "cat >> f",
                    "cat < f",
                    "cat 2>f",
                    "cat &>f",
                    "cat << F",
                    "cat <<< a",
                ],
            ),
            (
                "les variables et les substitutions ($, `…`)",
                &[
                    "cat $X",
                    "cat ${X}",
                    "cat $?",
                    "cat $(x)",
                    "cat $((1))",
                    "cat `x`",
                    "cat \"$X\"",
                    "cat \"`x`\"",
                    "cat $1",
                    "cat $!",
                    "cat \"${!x}\"",
                ],
            ),
            (
                "les guillemets $'…' et $\"…\"",
                &["cat $'a'", "cat $\"a\"", "cat x$'a'"],
            ),
            (
                "les motifs (*, ?, [ ])",
                &[
                    "cat *",
                    "cat a?",
                    "cat [ab]",
                    "cat a]",
                    "cat [!a]",
                    "curl http://10.10.0.10/?a=1",
                ],
            ),
            (
                "les accolades à développer ({a,b}, {1..5})",
                &["cat {a,b}", "cat x{1..5}", "cat {a{b},c}", "cat {'a',b}"],
            ),
            (
                "le tilde (~)",
                &["cat ~", "cat ~/a", "cat '~'", "cat \"\"~a"],
            ),
            ("les commentaires (#)", &["cat a # b", "#"]),
            (
                "les affectations (NOM=valeur)",
                &["A=1", "A=1 cat a", "_a1+=x"],
            ),
            (
                "les retours à la ligne",
                &[
                    "cat a\ncat b",
                    "cat 'a\nb'",
                    "cat \"a\nb\"",
                    "cat a\\\nb",
                    "cat \"a\\\nb\"",
                ],
            ),
            (
                "le rappel de l'historique (!, ^)",
                &[
                    "!!",
                    "!1",
                    "!cat",
                    "cat a!b",
                    "cat \"a!b\"",
                    "^a^b",
                    "cat !;",
                    "cat \"!cat",
                ],
            ),
            ("le mot-clé « for »", &["for i in a"]),
            ("le mot-clé « ! »", &["! cat a"]),
            ("le mot-clé « { »", &["{ cat a"]),
            ("la commande « ls »", &["ls", "\\ls -l", "'ls'"]),
            ("la commande « man »", &["man cat"]),
            (
                "les commandes données par leur chemin (« /usr/bin/cat »)",
                &["/usr/bin/cat a"],
            ),
            ("les commandes données par leur chemin (« ./x »)", &["./x"]),
        ] {
            let expected = (format!("(CyberLab) pas encore porté : {what}"), 1);
            for line in lines {
                assert_eq!(terminal.fail(line), expected, "{line}");
            }
        }
        assert_eq!(terminal.events(), []);
    }

    #[test]
    fn protegees_ces_formes_sont_de_simples_caracteres() {
        let line =
            r#"cat '|' "a;b" \& '$X' \$X '*' "?" \[ '#a' a#b '{a,b}' '`' a~ '!!' \! a!= x=1"#;
        let mut terminal = Terminal::new();
        let (message, exit_code) = terminal.fail(line);
        assert_eq!(exit_code, 1);
        assert_eq!(message.lines().count(), 17);
        assert!(
            message
                .lines()
                .all(|line| line.ends_with(": No such file or directory"))
        );
    }
}

#[test]
fn un_point_d_exclamation_ne_rappelle_pas_toujours_l_historique() {
    for line in [
        "a!",
        "a! b",
        "a!=b",
        "!(a)",
        "'!!'",
        r"\!a",
        r#""a!""#,
        "\"!\u{a0}\"",
        "a\\",
    ] {
        assert!(!recalls_history(line), "{line}");
    }
    for line in [
        "!a", "a!b", r#"'a'!b"#, r#""a!b""#, "a!'b'", "!\"a\"", "^", "[!a", "${!a",
    ] {
        assert!(recalls_history(line), "{line}");
    }
}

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
fn une_commande_a_4096_mots_au_plus() {
    let mut terminal = Terminal::new();
    let line = |words: usize| format!("nmpa{}", " a".repeat(words - 1));
    let refused = terminal.run(&line(4097));
    let message = "bash: (CyberLab) nombre de mots d'une commande limité à 4096";
    assert_eq!((refused.stderr(), refused.exit_code()), (message, 1));
    let chunks = &serde_json::json!(refused)["chunks"];
    assert_eq!(
        chunks,
        &serde_json::json!([{ "stream": "stderr", "text": message }])
    );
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
    fn la_ligne_qui_remplit_le_journal_affiche_sa_sortie_puis_le_message() {
        let mut terminal = Terminal::new();
        fill(terminal.events_mut(), 1);
        let output = terminal.run("cat mission.txt");
        let shown = (output.stdout(), output.stderr(), output.exit_code());
        assert_eq!(shown, ("Bienvenue", FULL_LOG_MESSAGE, 1));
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
        screen.print_error("e2");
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
        screen.print(&"🔑".repeat(1024 * 1024 + 1));
        let output = screen.into_output(0);
        let kept = output
            .stdout()
            .strip_suffix("\n(CyberLab) sortie tronquée à 1 Mio\n");
        assert_eq!(kept.map(|text| text.chars().count()), Some(1024 * 1024));
    }

    #[test]
    fn un_refus_n_a_pas_de_morceaux() {
        let refusal = json!(super::super::ExecOutput::from(LineError::from(
            Unported::Pipe
        )));
        assert_eq!(refusal.get("chunks"), None);
        assert_eq!(refusal["exitCode"], 1);
    }
}
