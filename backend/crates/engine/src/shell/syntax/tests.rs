use std::time::Duration;

use super::ast::{
    Command, Connector, Descriptor, Expansion, QuotedPart, RedirectKind, Script, Segment,
    SimpleCommand, Word, is_name,
};
use super::error::SyntaxError;
use super::lexer::{Operator, TokenKind};
use super::nesting::MAX_NESTING;
use super::parser::MAX_LOOP_NESTING;
use super::tokens::Tokens;
use super::{ScriptReader, last_token, parse, parse_operand};
use crate::testing::on_small_stack;

fn script(text: &str) -> Script {
    parse(text).unwrap_or_else(|error| panic!("{text:?} : {error}"))
}

/// Message d'erreur d'un texte refusé.
fn refusal(text: &str) -> String {
    match parse(text) {
        Ok(script) => panic!("{text:?} est accepté : {script:?}"),
        Err(error) => error.to_string(),
    }
}

fn near(token: &str) -> String {
    format!("bash: syntax error near unexpected token `{token}'")
}

fn only(text: &str) -> SimpleCommand {
    match script(text).items.remove(0).pipeline.commands.remove(0) {
        Command::Simple(command) => command,
        Command::For(_) => panic!("commande simple attendue"),
    }
}

fn raws(words: &[Word]) -> Vec<&str> {
    words.iter().map(Word::raw).collect()
}

/// Mots de chaque commande, sans leurs guillemets.
fn arguments(text: &str) -> Vec<Vec<String>> {
    let commands = script(text)
        .items
        .into_iter()
        .flat_map(|item| item.pipeline.commands);
    let of_command = |command| match command {
        Command::Simple(command) => command
            .words
            .iter()
            .map(|word| word.literal_text().unwrap_or("<dev>".into()))
            .collect(),
        Command::For(_) => panic!("commande simple attendue"),
    };
    commands.map(of_command).collect()
}

fn literal(text: &str) -> Segment {
    Segment::Literal(text.to_owned())
}

fn protected(text: &str) -> Segment {
    Segment::Protected(text.to_owned())
}

fn variable(name: &str) -> Expansion {
    Expansion::Variable(name.to_owned())
}

mod tokens {
    use super::*;

    /// Forme courte : les opérateurs sont précédés de `op:`, les redirections de `r:`.
    fn shape(text: &str) -> Vec<String> {
        let tokens = Tokens::read_all(text);
        assert_eq!(tokens.failure(), None, "{text}");
        let kinds = tokens.into_iter().map(|token| &token.kind);
        kinds
            .map(|kind| match kind {
                TokenKind::Word(word) => word.raw().to_owned(),
                TokenKind::Operator(_) => format!("op:{kind}"),
                TokenKind::Redirect { .. } => format!("r:{kind}"),
            })
            .collect()
    }

    fn segments(text: &str) -> Vec<Segment> {
        only(text).words.remove(1).segments().to_vec()
    }

    #[test]
    fn operateurs_de_liste_et_de_tube() {
        assert_eq!(
            shape("a; b && c || d"),
            ["a", "op:;", "b", "op:&&", "c", "op:||", "d"]
        );
        assert_eq!(shape("a|b|&c&"), ["a", "op:|", "b", "op:|&", "c", "op:&"]);
        assert_eq!(shape("a;;b\nc"), ["a", "op:;;", "b", "op:newline", "c"]);
        assert_eq!(shape("(a)"), ["op:(", "a", "op:)"]);
    }

    #[test]
    fn redirections_et_descripteurs_colles() {
        assert_eq!(
            shape("cat x | grep y > out 2>&1"),
            ["cat", "x", "op:|", "grep", "y", "r:>", "out", "r:2>&", "1"]
        );
        assert_eq!(
            shape("cmd &>all &>> b"),
            ["cmd", "r:&>", "all", "r:&>>", "b"]
        );
        assert_eq!(
            shape("cmd 2>> err 007<x"),
            ["cmd", "r:2>>", "err", "r:7<", "x"]
        );
        assert_eq!(
            shape("a >| f <> g <& h << EOF <<< x"),
            [
                "a", "r:>|", "f", "r:<>", "g", "r:<&", "h", "r:<<", "EOF", "r:<<<", "x"
            ]
        );
    }

    #[test]
    fn un_chiffre_n_est_un_descripteur_que_seul_sans_guillemets_et_colle() {
        assert_eq!(shape("echo a2>f"), ["echo", "a2", "r:>", "f"]);
        assert_eq!(shape("echo 2 > f"), ["echo", "2", "r:>", "f"]);
        assert_eq!(shape("echo \"2\">f"), ["echo", "\"2\"", "r:>", "f"]);
        assert_eq!(shape("echo 2&>f"), ["echo", "2", "r:&>", "f"]);
        assert_eq!(shape("echo ٢>f"), ["echo", "٢", "r:>", "f"]);
    }

    #[test]
    fn un_mot_garde_sa_forme_ecrite_et_ses_morceaux() {
        assert_eq!(
            shape(r#"echo "a b" 'c d' e\ f a\;b "<z>""#),
            ["echo", "\"a b\"", "'c d'", "e\\ f", "a\\;b", "\"<z>\""]
        );
        let segments = segments(r#"echo x"a b"'c'\d$'\x41\n'"#);
        let quoted = Segment::DoubleQuoted(vec![QuotedPart::Literal("a b".into())]);
        assert_eq!(
            segments,
            [
                literal("x"),
                quoted,
                protected("c"),
                protected("d"),
                protected("A\n")
            ]
        );
    }

    #[test]
    fn entre_guillemets_doubles_seuls_quatre_caracteres_sont_echappables() {
        let expected = QuotedPart::Literal("a\"b\\c$é".into());
        assert_eq!(
            segments("echo \"a\\\"b\\c\\$\\\né\""),
            [Segment::DoubleQuoted(vec![expected])]
        );
    }

    #[test]
    fn les_developpements_sont_reconnus_mais_pas_analyses() {
        let part = QuotedPart::Expansion;
        assert_eq!(
            segments("echo $HOME${USER}x\"$1 $(id -u) `who \\`a\\``\"$?$(echo \"(a)\")$((1+(2)))$"),
            [
                Segment::Expansion(variable("HOME")),
                Segment::Expansion(Expansion::Parameter("USER".into())),
                literal("x"),
                Segment::DoubleQuoted(vec![
                    part(variable("1")),
                    QuotedPart::Literal(" ".into()),
                    part(Expansion::Command("id -u".into())),
                    QuotedPart::Literal(" ".into()),
                    part(Expansion::Command("who `a`".into())),
                ]),
                Segment::Expansion(variable("?")),
                Segment::Expansion(Expansion::Command("echo \"(a)\"".into())),
                Segment::Expansion(Expansion::Arithmetic("1+(2)".into())),
                literal("$"),
            ]
        );
    }

    #[test]
    fn dans_des_accents_graves_l_echappement_d_un_guillemet_depend_du_contexte() {
        let command = |text: &str| Expansion::Command(text.to_owned());
        assert_eq!(
            segments(r#"echo `a \"b\" \$X`"#),
            [Segment::Expansion(command(r#"a \"b\" $X"#))]
        );
        assert_eq!(
            segments(r#"echo "`a \"b\" \$X`""#),
            [Segment::DoubleQuoted(vec![QuotedPart::Expansion(command(
                r#"a "b" $X"#
            ))])]
        );
        // `(1+1)` entre accents graves est un sous-shell, pas un calcul.
        assert_eq!(
            segments("echo `(1+1)`"),
            [Segment::Expansion(command("(1+1)"))]
        );
    }

    #[test]
    fn la_fin_d_un_developpement_suit_ses_guillemets_et_ses_parentheses() {
        let content = |text: &str| match &segments(&format!("echo {text}"))[0] {
            Segment::Expansion(Expansion::Command(content) | Expansion::Parameter(content)) => {
                content.clone()
            }
            other => panic!("{other:?}"),
        };
        for inner in [
            "a ')' b",
            "a \")\" b",
            "a \\) (b)",
            "`)` ${X:-)}",
            "a \"$(b \")\")\"",
        ] {
            assert_eq!(content(&format!("$({inner})")), inner);
        }
        for inner in ["X:-'}'", "X:-\"}\"", "X:-{a}", "X:-$(echo })", "X:-${Y:-}"] {
            assert_eq!(content(&format!("${{{inner}}}")), inner);
        }
        // Entre guillemets doubles, l'apostrophe est un caractère ordinaire dans `${…}`.
        assert!(parse("echo \"${X:-l'}\"").is_ok());
        assert_eq!(
            refusal("echo ${X:-l'}"),
            "bash: unexpected EOF while looking for matching `}'"
        );
    }

    #[test]
    fn commentaires_et_continuation_de_ligne() {
        assert_eq!(
            shape("echo a # commentaire ; rm x\necho b#c"),
            ["echo", "a", "op:newline", "echo", "b#c"]
        );
        assert_eq!(shape("echo a \\\n b\\\nc \\\n#d"), ["echo", "a", "b\\\nc"]);
        assert_eq!(only("ec\\\nho").words[0].literal_text().unwrap(), "echo");
    }

    #[test]
    fn lignes_des_jetons_et_du_mot_illisible() {
        let tokens = Tokens::read_all("a b\n# commentaire\nc \\\n d; e\n\"x");
        let lines: Vec<String> = tokens
            .into_iter()
            .map(|token| format!("{}@{}", token.kind, token.line))
            .collect();
        assert_eq!(
            lines,
            [
                "a@1",
                "b@1",
                "newline@1",
                "newline@2",
                "c@3",
                "d@4",
                ";@4",
                "e@4",
                "newline@4"
            ]
        );
        assert_eq!(tokens.failure(), Some(&(SyntaxError::Unclosed('"'), 5)));
    }

    #[test]
    fn dernier_mot_d_une_ligne() {
        assert_eq!(last_token("ls 'a b'").as_deref(), Some("'a b'"));
        assert_eq!(last_token("ls 2>").as_deref(), Some("2>"));
        assert_eq!(last_token("ls\n").as_deref(), Some(""));
        assert_eq!(last_token("ls 'a"), None);
        assert_eq!(last_token("# rien"), None);
        let tokens = Tokens::read_all(";");
        let kind = tokens.first().map(|token| &token.kind);
        assert_eq!(kind, Some(&TokenKind::Operator(Operator::Semicolon)));
    }
}

mod operands {
    use super::*;

    #[test]
    fn tout_le_texte_est_un_seul_mot() {
        assert_eq!(
            parse_operand("a; b 'c d' $\"e\"\\\n", false).unwrap(),
            [
                literal("a; b "),
                protected("c d"),
                literal(" $"),
                Segment::DoubleQuoted(vec![QuotedPart::Literal("e".into())]),
                protected("\n"),
            ]
        );
    }

    #[test]
    fn entre_guillemets_les_apostrophes_restent_et_les_guillemets_partent() {
        let parts = |text| match parse_operand(text, true).unwrap().remove(0) {
            Segment::DoubleQuoted(parts) => parts,
            other => panic!("{other:?}"),
        };
        assert_eq!(
            parts("a \"b\" 'c' \\\" \\n $X"),
            [
                QuotedPart::Literal("a b 'c' \" \\n ".into()),
                QuotedPart::Expansion(variable("X"))
            ]
        );
        assert_eq!(parts(""), []);
    }

    #[test]
    fn un_developpement_inacheve_est_refuse() {
        let unclosed = |delimiter| Err(SyntaxError::Unclosed(delimiter));
        assert_eq!(parse_operand("a'b", false), unclosed('\''));
        assert_eq!(parse_operand("a\"b", false), unclosed('"'));
        assert_eq!(parse_operand("$'b\\'", false), unclosed('\''));
        assert_eq!(parse_operand("a`b", true), unclosed('`'));
        assert_eq!(parse_operand("${b", true), unclosed('}'));
    }
}

mod commands {
    use super::*;

    #[test]
    fn listes_et_tubes() {
        let script = script("a; b && c | d || e\n\nf");
        let connectors: Vec<Connector> = script.items.iter().map(|item| item.connector).collect();
        assert_eq!(
            connectors,
            [
                Connector::Sequence,
                Connector::Sequence,
                Connector::And,
                Connector::Or,
                Connector::Sequence
            ]
        );
        let lengths: Vec<usize> = script
            .items
            .iter()
            .map(|item| item.pipeline.commands.len())
            .collect();
        assert_eq!(lengths, [1, 1, 2, 1, 1]);
    }

    #[test]
    fn mots_sans_leurs_guillemets() {
        assert_eq!(
            arguments(r#"echo "a b" 'c d' e\ f "a\"b" "c\d" 'e\f' "" a\"#),
            [[
                "echo", "a b", "c d", "e f", "a\"b", "c\\d", "e\\f", "", "a\\"
            ]]
        );
        assert_eq!(arguments("echo $X \"a$X\""), [["echo", "<dev>", "<dev>"]]);
        assert_eq!(
            arguments("\"for\" x; echo if"),
            [["for", "x"], ["echo", "if"]]
        );
    }

    #[test]
    fn redirections() {
        let redirects = |text| {
            let redirects = only(text).redirects.into_iter();
            redirects
                .map(|redirect| (redirect.kind, redirect.target.raw().to_owned()))
                .collect::<Vec<_>>()
        };
        let output = |from, appends| RedirectKind::Output { from, appends };
        let (standard, errors) = (Descriptor::Output, Descriptor::Errors);
        assert_eq!(
            redirects("cat < in 0<b > c 1>> d 2>e 2>>f >|g"),
            [
                (RedirectKind::Input, "in".into()),
                (RedirectKind::Input, "b".into()),
                (output(standard, false), "c".into()),
                (output(standard, true), "d".into()),
                (output(errors, false), "e".into()),
                (output(errors, true), "f".into()),
                (output(standard, false), "g".into()),
            ]
        );
        assert_eq!(
            redirects("cmd &> a &>> b >&2 2>&1"),
            [
                (RedirectKind::OutputAndErrors { appends: false }, "a".into()),
                (RedirectKind::OutputAndErrors { appends: true }, "b".into()),
                (RedirectKind::Duplicate { from: standard }, "2".into()),
                (RedirectKind::Duplicate { from: errors }, "1".into()),
            ]
        );
        // Une redirection peut être seule, ou précéder la commande.
        assert!(only("> f").words.is_empty());
        assert_eq!(arguments("2>/dev/null ls x"), [["ls", "x"]]);
    }

    #[test]
    fn affectations_devant_la_commande_seulement() {
        let command = only("A=1 B+='x y' C= D=~/x:$Y=2 cmd E=2");
        let value = |index: usize| command.assignments[index].value.as_slice();
        let names: Vec<(&str, bool)> = command
            .assignments
            .iter()
            .map(|assignment| (assignment.name.as_str(), assignment.appends))
            .collect();
        assert_eq!(
            names,
            [("A", false), ("B", true), ("C", false), ("D", false)]
        );
        assert_eq!(value(0), [literal("1")]);
        assert_eq!(value(1), [protected("x y")]);
        assert_eq!(value(2), []);
        assert_eq!(
            value(3),
            [
                literal("~/x:"),
                Segment::Expansion(variable("Y")),
                literal("=2")
            ]
        );
        assert_eq!(raws(&command.words), ["cmd", "E=2"]);
        for text in ["1A=2", "é=2", "'A'=2", "A'='2", "=2", "a+b=2", "+=2"] {
            assert_eq!(only(text).assignments, [], "{text}");
        }
    }

    #[test]
    fn lignes_vides_commentaires_et_separateurs_finaux() {
        for blank in ["", "   # rien", "\n\n \n"] {
            assert_eq!(script(blank).items, [], "{blank:?}");
        }
        assert_eq!(arguments("a;"), [["a"]]);
        assert_eq!(arguments("a &&\n b |\n\n c"), [["a"], ["b"], ["c"]]);
    }

    #[test]
    fn commande_seule_sur_sa_ligne() {
        let words = |text: &str| {
            let script = parse(text).ok()?;
            let command = script.lone_command()?;
            let words = command.words.iter().map(Word::literal_text);
            words.collect::<Option<Vec<String>>>()
        };
        assert_eq!(
            words("ls -la '/a b' # rien").unwrap(),
            ["ls", "-la", "/a b"]
        );
        for text in [
            "",
            "# rien",
            "ls; pwd",
            "ls && pwd",
            "ls | cat",
            "a > out",
            "A=1 a",
            "a $F",
            "echo \"x",
            "for x in a; do b; done",
        ] {
            assert_eq!(words(text), None, "{text}");
        }
    }

    #[test]
    fn noms_de_variables() {
        assert!(["A", "_x1", "nom_2"].into_iter().all(is_name));
        assert!(!["", "1a", "a-b", "é", "a b"].into_iter().any(is_name));
    }
}

mod loops {
    use super::*;

    fn loop_of(text: &str) -> super::super::ForLoop {
        match script(text).items.remove(0).pipeline.commands.remove(0) {
            Command::For(command) => command,
            Command::Simple(_) => panic!("boucle attendue"),
        }
    }

    #[test]
    fn mots_corps_et_redirections() {
        let command = loop_of("for i in a 'b c' $X; do echo $i; ls; done > f 2>&1");
        assert_eq!(command.name, "i");
        assert_eq!(raws(&command.items.unwrap()), ["a", "'b c'", "$X"]);
        assert_eq!(command.body.items.len(), 2);
        assert_eq!(command.redirects.len(), 2);
        assert_eq!(loop_of("for x in; do :; done").items, Some(vec![]));
    }

    #[test]
    fn sans_mots_sur_plusieurs_lignes_ou_dans_un_tube() {
        assert_eq!(loop_of("for x; do :; done").items, None);
        assert_eq!(loop_of("for x\n\ndo :; done").items, None);
        let command = loop_of("\nfor x in 1 2\ndo\n echo $x\ndone");
        assert_eq!((command.line, command.body.items.len()), (2, 1));
        let Command::Simple(inner) = &command.body.items[0].pipeline.commands[0] else {
            panic!("commande simple attendue");
        };
        assert_eq!(inner.line, 4);
        let script = script("for x in 1; do echo $x; done | cat; echo fin");
        assert_eq!(script.items[0].pipeline.commands.len(), 2);
        assert_eq!(script.items.len(), 2);
    }

    #[test]
    fn erreurs() {
        let end = "bash: syntax error: unexpected end of file";
        assert_eq!(refusal("for"), near("newline"));
        assert_eq!(refusal("for ;"), near(";"));
        assert_eq!(refusal("for i in 1 2; do echo $i"), end);
        assert_eq!(refusal("for i in 1 2"), end);
        assert_eq!(refusal("for i in 1 2; echo $i; done"), near("echo"));
        assert_eq!(refusal("for i in 1; do done"), near("done"));
        assert_eq!(refusal("for i in 1; do do\\\nne"), near("done"));
        assert_eq!(refusal("for i in 1; do"), end);
        assert_eq!(refusal("for i in 1; do :; done x"), near("x"));
        assert_eq!(refusal("for i in 1; do :; done (x)"), near("("));
        assert_eq!(refusal("done"), near("done"));
        assert_eq!(refusal("do x"), near("do"));
        assert_eq!(
            refusal("for 1x in a; do :; done"),
            "bash: `1x': not a valid identifier"
        );
        assert_eq!(
            refusal("for $x in a; do :; done"),
            "bash: `$x': not a valid identifier"
        );
    }
}

mod refusals {
    use super::*;

    #[test]
    fn texte_inacheve() {
        for (text, delimiter) in [
            ("echo \"x", '"'),
            ("echo 'x", '\''),
            ("echo $'x\\'", '\''),
            ("echo `x", '`'),
            ("echo $(x", ')'),
            ("echo ${x", '}'),
            ("echo \"$(x\"", ')'),
            ("echo $(x 'y)", ')'),
        ] {
            let expected = format!("bash: unexpected EOF while looking for matching `{delimiter}'");
            assert_eq!(refusal(text), expected, "{text}");
        }
        for text in ["a |", "a &&", "a ||", "a |\n\n"] {
            assert_eq!(
                refusal(text),
                "bash: syntax error: unexpected end of file",
                "{text:?}"
            );
        }
    }

    #[test]
    fn jeton_inattendu() {
        for (text, token) in [
            ("| a", "|"),
            ("a | | b", "|"),
            ("; a", ";"),
            ("a; ; b", ";"),
            ("a ;; b", ";;"),
            ("&& a", "&&"),
            ("a && || b", "||"),
            ("& a", "&"),
            ("a )", ")"),
            ("echo a(b", "("),
            ("echo >", "newline"),
            ("echo > | a", "|"),
            ("echo > ; a", ";"),
            ("echo > \n a", "newline"),
            ("echo > 2> a", "2>"),
        ] {
            assert_eq!(refusal(text), near(token), "{text:?}");
        }
    }

    /// Un guillemet jamais fermé est vu avant toute erreur de construction.
    #[test]
    fn premiere_erreur_signalee() {
        for text in ["cat a | \"b", "; \"b", "(a) \"b", "while \"b"] {
            assert_eq!(
                refusal(text),
                "bash: unexpected EOF while looking for matching `\"'",
                "{text}"
            );
        }
        assert_eq!(refusal("a 3< | b"), near("|"));
        assert_eq!(refusal("a & ; b"), SyntaxError::Background.to_string());
    }

    #[test]
    fn formes_qui_ne_sont_pas_simulees() {
        let background = "(CyberLab) les tâches de fond (&) ne sont pas simulées";
        assert_eq!(refusal("a &"), background);
        assert_eq!(refusal("sleep 1 & ls"), background);
        assert_eq!(
            refusal("(cd /tmp; ls)"),
            "(CyberLab) les sous-shells « ( … ) » ne sont pas simulés."
        );
        assert_eq!(
            refusal("f() { a; }"),
            "(CyberLab) les fonctions ne sont pas simulées."
        );
        assert_eq!(refusal("f x() { a; }"), near("("));
        for keyword in ["while", "if", "case", "until", "function", "{", "!", "[["] {
            assert_eq!(
                refusal(&format!("{keyword} x")),
                format!("(CyberLab) le mot-clé « {keyword} » n'est pas simulé.")
            );
        }
        for (text, operator) in [
            ("a << b", "<<"),
            ("a <<< b", "<<<"),
            ("a <& b", "<&"),
            ("a 9<> b", "<>"),
            ("a |& b", "|&"),
            ("a 2< f", "2<"),
            ("a 0> f", "0>"),
            ("a 0>| f", "0>|"),
        ] {
            assert_eq!(
                refusal(text),
                format!("(CyberLab) l'opérateur « {operator} » n'est pas simulé."),
                "{text}"
            );
        }
        for text in ["a 3> f", "a 3< f", "a 99999999999999999999999> f"] {
            assert_eq!(
                refusal(text),
                "(CyberLab) les descripteurs de fichier autres que 0, 1 et 2 ne sont pas simulés."
            );
        }
    }
}

mod script_reading {
    use super::*;

    /// Ce que donne chaque lecture : la ligne et le premier mot, ou l'erreur.
    fn steps(text: &str) -> Vec<String> {
        let describe = |step| match step {
            Ok(Script { items }) => match &items[0].pipeline.commands[0] {
                Command::Simple(command) => format!("{} {}", command.line, command.words[0].raw()),
                Command::For(command) => format!("{} for", command.line),
            },
            Err(super::super::ScriptError { error, line, near }) => {
                let near = near.map_or(String::new(), |near| format!(" [{near}]"));
                format!("line {line}: {error}{near}")
            }
        };
        ScriptReader::new(text).map(describe).collect()
    }

    #[test]
    fn une_ligne_a_la_fois() {
        assert_eq!(
            steps("\n# rien\na; b\nfor x in 1\ndo c\ndone; d;\n\ne &&\nf"),
            ["3 a", "4 for", "8 e"]
        );
        assert_eq!(steps(""), [""; 0]);
        assert_eq!(steps("a;"), ["1 a"]);
    }

    /// Travail de chaque étape : tout le texte est parcouru une fois, ses jetons seulement quand leur ligne vient.
    #[test]
    fn le_texte_est_decoupe_au_fur_et_a_mesure() {
        let costs = |text: &str| {
            let mut reader = ScriptReader::new(text);
            let mut costs = Vec::new();
            while reader.next().is_some() {
                costs.push(reader.take_work());
            }
            costs
        };
        let dense = ":\n".repeat(32_000);
        // Une ligne : un mot (2 unités) et son retour (1).
        let steps = costs(&dense);
        assert_eq!(steps.len(), 32_000);
        assert!(steps[1..].iter().all(|work| *work <= 3));
        assert_eq!(steps.iter().sum::<u64>(), 1_000 + 32_000 * 3);
        // Une erreur ne fait pas lire la suite : le parcours du texte, et trois jetons.
        assert_eq!(costs(&format!(")\n{dense}")), [1_001 + 2]);
        // Un mot jamais fermé coûte les morceaux qu'il a pu donner.
        let text = format!("\"{}", "$a\n$".repeat(1_600));
        assert_eq!(costs(&text), [101 + 3_200]);
        // Les morceaux d'un mot comptent, ceux des guillemets doubles compris.
        assert_eq!(costs("$a'b'\"$c d\""), [1 + 1 + 5]);
    }

    #[test]
    fn une_erreur_n_arrete_le_script_qu_a_sa_ligne() {
        assert_eq!(
            steps("echo a\necho )\necho b"),
            [
                "1 echo",
                "line 2: bash: syntax error near unexpected token `)' [echo )]"
            ]
        );
        assert_eq!(
            steps("a\nfor x in 1; do\nb\n"),
            ["1 a", "line 4: bash: syntax error: unexpected end of file"]
        );
        assert_eq!(
            steps("a\nif b\n"),
            [
                "1 a",
                "line 2: (CyberLab) le mot-clé « if » n'est pas simulé."
            ]
        );
        assert_eq!(
            steps("\n\n)\na"),
            ["line 3: bash: syntax error near unexpected token `)' [)]"]
        );
    }

    #[test]
    fn un_guillemet_jamais_ferme_arrete_la_ligne_qui_le_contient() {
        let error = "bash: unexpected EOF while looking for matching `\"'";
        assert_eq!(
            steps("a\nb \"x\nc"),
            ["1 a".into(), format!("line 2: {error}")]
        );
        assert_eq!(
            steps("a\nb |\nc \"x"),
            ["1 a".into(), format!("line 3: {error}")]
        );
        // Un mot-clé refusé ne passe devant que s'il est suivi d'un mot lisible.
        assert_eq!(steps("if \"x"), [format!("line 1: {error}")]);
        assert_eq!(
            steps("if a \"x"),
            ["line 1: (CyberLab) le mot-clé « if » n'est pas simulé."]
        );
        // Une erreur de construction placée avant est vue en premier.
        assert_eq!(
            steps("a )\nb \"x"),
            ["line 1: bash: syntax error near unexpected token `)' [a )]"]
        );
    }

    #[test]
    fn une_ligne_trop_longue_arrete_le_script() {
        let long = "é".repeat(4097);
        let error = "(CyberLab) ligne limitée à 4096 caractères";
        assert_eq!(
            steps(&format!("a\nb {long}\nc")),
            ["1 a".into(), format!("line 2: {error}")]
        );
        assert_eq!(steps(&long), [format!("line 1: {error}")]);
        assert_eq!(
            steps(&format!("a\nb \"x\n{long}\ny\"\n")),
            ["1 a".into(), format!("line 3: {error}")]
        );
        assert_eq!(steps(&format!("{}\nb", &long[..8192])).len(), 2);
    }
}

mod limits {
    use super::*;

    const NESTING: &str =
        "bash: (CyberLab) niveau d'imbrication des guillemets et substitutions limité à 64";

    fn nested(opening: &str, closing: &str, count: usize) -> String {
        format!("echo {}x{}", opening.repeat(count), closing.repeat(count))
    }

    #[test]
    fn imbrication_des_guillemets_et_substitutions() {
        on_small_stack(|| {
            for (opening, closing, levels) in [
                ("${X:-", "}", 1),
                ("\"$(", ")\"", 2),
                ("${X:-$(a ", ")}", 2),
                ("\"${X:-", "}\"", 2),
            ] {
                assert!(parse(&nested(opening, closing, MAX_NESTING / levels)).is_ok());
                for count in [MAX_NESTING / levels + 2, 20_000] {
                    let closed = nested(opening, closing, count);
                    assert_eq!(refusal(&closed), NESTING, "{opening}");
                    let unclosed = format!("echo {}", opening.repeat(count));
                    assert_eq!(refusal(&unclosed), NESTING, "{opening}");
                    assert_eq!(
                        parse_operand(&closed, true),
                        Err(SyntaxError::TooNested(super::super::nesting::NESTING_LIMIT))
                    );
                }
            }
            assert!(parse(&nested("${X:-", "}", MAX_NESTING + 1)).is_ok());
            // De simples parenthèses ne comptent pas : elles sont suivies sans pile.
            assert!(parse(&nested("$(", ")", 20_000)).is_ok());
        });
    }

    #[test]
    fn imbrication_des_boucles() {
        on_small_stack(|| {
            let nested =
                |count: usize| "for a in b; do ".repeat(count) + ":" + &"; done".repeat(count);
            assert!(parse(&nested(MAX_LOOP_NESTING)).is_ok());
            for count in [MAX_LOOP_NESTING + 1, 10_000] {
                assert_eq!(
                    refusal(&nested(count)),
                    "(CyberLab) boucles for imbriquées limitées à 32."
                );
            }
            // Des boucles qui se suivent ne sont pas imbriquées.
            assert!(parse(&"for a in b; do :; done; ".repeat(40)).is_ok());
        });
    }

    /// Formes qui obligent à chercher une fin, à compter les lignes ou à reprendre une lecture.
    const REPEATED: [&str; 29] = [
        "a\n",
        "a ",
        "a",
        "'",
        "''",
        "\"",
        "\"\"",
        "`",
        "``",
        "$",
        "$'",
        "$(",
        "$(a)",
        "${",
        "${a}",
        "\\",
        "\\\n",
        "#",
        "#\n",
        "a;\n",
        "1>",
        "$((",
        "$'\\'",
        "é",
        "a|\n",
        "A=1 ",
        "\"$(\"\")\"",
        "for a in b; do :; done\n",
        "a &&\n",
    ];

    /// Lit `text` de toutes les manières.
    fn read(text: &str) {
        let _ = parse(text);
        let _ = parse_operand(text, true);
        let _ = parse_operand(text, false);
        let _ = ScriptReader::new(text).count();
    }

    /// Un script de la taille maximale est accepté ou refusé, jamais fatal.
    #[test]
    fn script_de_la_taille_maximale() {
        for unit in REPEATED {
            read(&unit.repeat(100_000 / unit.len()));
        }
    }

    /// Quatre fois plus de texte demande quatre fois plus de temps ; seize fois si chaque mot obligeait à relire tout
    /// le texte. Le meilleur temps de plusieurs essais écarte les ralentissements de la machine.
    #[test]
    #[allow(
        clippy::disallowed_types,
        clippy::disallowed_methods,
        reason = "mesure du temps réel"
    )]
    fn temps_proportionnel_au_texte() {
        let time = |text: &str| {
            let start = std::time::Instant::now();
            read(text);
            start.elapsed()
        };
        for unit in REPEATED {
            let short = unit.repeat(2_000 / unit.len());
            let long = short.repeat(4);
            let (mut shortest, mut longest) = (Duration::MAX, Duration::MAX);
            let is_linear = (0..10).any(|attempt| {
                shortest = shortest.min(time(&short));
                longest = longest.min(time(&long));
                attempt >= 2 && longest < shortest * 8
            });
            assert!(is_linear, "{unit:?} : {shortest:?} puis {longest:?}");
        }
    }
}

mod escapes {
    use super::super::escapes::{Decoded, EscapeStyle};

    fn decoded(style: EscapeStyle, text: &str) -> String {
        let Decoded {
            text, stops_output, ..
        } = style.decode(text);
        assert!(!stops_output, "{text}");
        text
    }

    #[test]
    fn sequences_communes() {
        for style in [
            EscapeStyle::AnsiQuotes,
            EscapeStyle::Echo,
            EscapeStyle::PrintfFormat,
        ] {
            assert_eq!(
                decoded(style, r"\a\b\e\E\f\n\r\t\v\\"),
                "\u{7}\u{8}\u{1b}\u{1b}\u{c}\n\r\t\u{b}\\"
            );
            assert_eq!(decoded(style, r"\x41\x4g\xg"), "A\u{4}g\\xg");
            assert_eq!(decoded(style, "\\é\\q\\🔑\\"), "\\é\\q\\🔑\\");
        }
        for style in [EscapeStyle::AnsiQuotes, EscapeStyle::Echo] {
            assert_eq!(decoded(style, r"\u00e9\U1F511\u"), "é🔑\\u");
            // Hors d'Unicode, ou moitié d'emoji : caractère de remplacement.
            assert_eq!(decoded(style, r"\U110000\ud83d"), "\u{fffd}\u{fffd}");
        }
        // Le format de `printf` ne lit pas ces deux-là.
        assert_eq!(
            decoded(EscapeStyle::PrintfFormat, r"\u00e9\U41"),
            r"\u00e9\U41"
        );
    }

    #[test]
    fn sequences_propres_a_chaque_ecriture() {
        use EscapeStyle::{AnsiQuotes, Echo, PrintfFormat};
        assert_eq!(
            decoded(AnsiQuotes, r#"\'\"\?\101\1019\400\cA\c"#),
            "'\"?AA9\0\u{1}\\c"
        );
        assert_eq!(decoded(PrintfFormat, r#"\'\"\?\101\cA"#), "\\'\"\\?A\\cA");
        assert_eq!(decoded(Echo, r#"\'\"\?\101\0101\0"#), "\\'\\\"\\?\\101A\0");
        // `\c` arrête la sortie de `echo -e`.
        let stopped = Echo.decode(r"a\cb");
        assert_eq!((stopped.text.as_str(), stopped.stops_output), ("a", true));
    }

    /// Les petits morceaux et les longs, recopiés d'un bloc, restent dans l'ordre.
    #[test]
    fn le_texte_ordinaire_est_garde_tel_quel() {
        for length in [1, 15, 16, 17, 40] {
            let plain = "é🔑a".repeat(length);
            let text = format!(r"{plain}\n{plain}\q{plain}\x41{plain}\");
            let expected = format!("{plain}\n{plain}\\q{plain}A{plain}\\");
            assert_eq!(decoded(EscapeStyle::Echo, &text), expected);
        }
    }

    /// Travail de décoder mille fois chaque morceau : le temps mesuré dans le module WebAssembly en dépend.
    #[test]
    fn chaque_sequence_compte_selon_le_temps_qu_elle_prend() {
        for (unit, work) in [
            ("a", 12 + 2),
            (r"\n", 25 + 400),
            (r"a\n", 37 + 600),
            (r"\q", 25 + 900),
            (r"\0", 25 + 1_200),
            (r"\0101", 62 + 2_100),
            (r"\x4", 37 + 1_500),
            (r"\xg", 37 + 2_000),
            (r"aaaaaaaaaaaaaaaaaaaa\n", 275 + 2_400),
        ] {
            let decoded = EscapeStyle::Echo.decode(&unit.repeat(1_000));
            assert_eq!(decoded.work, work, "{unit}");
        }
    }
}
