use std::borrow::Cow;
use std::collections::BTreeMap;

use super::{
    ArithmeticError, ArithmeticWork, Pattern, PatternText, PatternWork, Removal, evaluate,
};
use crate::testing::on_small_stack;

mod arithmetic {
    use super::*;

    type Values = BTreeMap<&'static str, String>;

    fn variables<const N: usize>(values: [(&'static str, &str); N]) -> Values {
        values
            .into_iter()
            .map(|(name, value)| (name, value.to_owned()))
            .collect()
    }

    fn compute(
        expression: &str,
        values: &Values,
        work: &mut ArithmeticWork,
    ) -> Result<i64, ArithmeticError> {
        let lookup = |name: &str| Ok(values.get(name).map(|value| Cow::from(value.as_str())));
        evaluate(expression, &lookup, work)
    }

    /// Valeur ou message d'erreur.
    fn with(expression: &str, values: &Values) -> String {
        match compute(expression, values, &mut ArithmeticWork::default()) {
            Ok(value) => value.to_string(),
            Err(error) => error.to_string(),
        }
    }

    fn value(expression: &str) -> String {
        with(expression, &Values::new())
    }

    fn limit(what: &str, maximum: usize) -> String {
        format!("bash: (CyberLab) {what} limité à {maximum}")
    }

    #[test]
    fn operations_et_priorites() {
        for (expression, expected) in [
            ("", "0"),
            ("  \u{a0}", "0"),
            ("1+2*3", "7"),
            ("(1+2)*3", "9"),
            ("10-3-2", "5"),
            ("2**10", "1024"),
            ("2**3**2", "512"),
            ("-2**2", "4"),
            ("-7/2", "-3"),
            ("-7%3", "-1"),
            ("1<<4|3&6^1", "19"),
            ("1||0&&0", "1"),
            ("5>3==1", "1"),
            ("3<=3, 4!=4", "0"),
            ("!0+~0", "0"),
            ("- -3 + +4", "7"),
            ("1?2:0?3:4", "2"),
            ("0?1:0?2:3,4", "4"),
            ("0 ? 1/0 : 5", "5"),
            ("0x1F+010+0X0a", "49"),
            ("1<<64", "1"),
            ("1<<-1", "-9223372036854775808"),
            ("-8>>1", "-4"),
        ] {
            assert_eq!(value(expression), expected, "{expression}");
        }
    }

    #[test]
    fn entiers_de_64_bits_qui_debordent() {
        for (expression, expected) in [
            ("9223372036854775807+1", "-9223372036854775808"),
            ("9223372036854775808", "-9223372036854775808"),
            ("99999999999999999999999", "200376420520689663"),
            ("(1<<63)/-1", "-9223372036854775808"),
            ("(1<<63)%-1", "0"),
            ("3**100", "-2984622845537545263"),
            ("-(1<<63)", "-9223372036854775808"),
            ("0**0", "1"),
        ] {
            assert_eq!(value(expression), expected, "{expression}");
        }
    }

    #[test]
    fn les_variables_sont_des_expressions() {
        let values = variables([
            ("i", "4"),
            ("a", " i + 1 "),
            ("vide", "  "),
            ("boucle", "boucle"),
        ]);
        assert_eq!(with("i>3 && i<5", &values), "1");
        assert_eq!(with("a*2 + vide + absente", &values), "10");
        assert_eq!(
            with("boucle", &values),
            "bash: boucle: expression recursion level exceeded"
        );
        // L'opérande inutile n'est pas évalué.
        assert_eq!(with("0 && boucle || 1 || boucle", &values), "1");
        assert_eq!(with("1 ? i : boucle", &values), "4");
    }

    #[test]
    fn l_erreur_d_une_variable_arrete_le_calcul() {
        #[derive(Debug, PartialEq)]
        enum Stop {
            Refused,
            Arithmetic(ArithmeticError),
        }
        impl From<ArithmeticError> for Stop {
            fn from(error: ArithmeticError) -> Self {
                Self::Arithmetic(error)
            }
        }
        let refuse = |_: &str| -> Result<Option<Cow<'static, str>>, Stop> { Err(Stop::Refused) };
        let mut work = ArithmeticWork::default();
        assert_eq!(evaluate("1+RANDOM", &refuse, &mut work), Err(Stop::Refused));
        assert_eq!(evaluate("0&&RANDOM", &refuse, &mut work), Ok(0));
        assert!(matches!(
            evaluate("1+", &refuse, &mut work),
            Err(Stop::Arithmetic(ArithmeticError::Invalid { .. }))
        ));
    }

    #[test]
    fn messages_d_erreur_de_bash() {
        for (expression, expected) in [
            ("1/0", "1/0: division by 0 (error token is \"0\")"),
            (
                "5 % (1-1) + 2",
                "5 % (1-1) + 2: division by 0 (error token is \"(1-1) + 2\")",
            ),
            (
                "2 ** -1",
                "2 ** -1: exponent less than 0 (error token is \"-1\")",
            ),
            (
                "1 2",
                "1 2: syntax error in expression (error token is \"2\")",
            ),
            (
                "1+ ",
                "1+ : syntax error: operand expected (error token is \"+\")",
            ),
            (
                "*2",
                "*2: syntax error: operand expected (error token is \"*2\")",
            ),
            ("(1", "(1: missing `)' (error token is \"\")"),
            (
                "1?2",
                "1?2: expected `:' for conditional expression (error token is \"\")",
            ),
            (
                "1 é🔑",
                "1 é🔑: syntax error: invalid arithmetic operator (error token is \"é🔑\")",
            ),
            (
                "1+08",
                "08: value too great for base (error token is \"08\")",
            ),
            (
                "1+2a",
                "1+2a: value too great for base (error token is \"2a\")",
            ),
            (
                "0xg",
                "0xg: value too great for base (error token is \"0xg\")",
            ),
            (
                "2#101",
                "(CyberLab) les bases « b#n » de $((…)) ne sont pas simulées",
            ),
        ] {
            assert_eq!(value(expression), format!("bash: {expected}"));
        }
        for expression in ["i++", "i=1", "1/0 + (i<<=2)", "--i", "1==="] {
            assert_eq!(
                value(expression),
                "bash: (CyberLab) les affectations dans $((…)) ne sont pas simulées : écris plutôt i=$((i+1))"
            );
        }
    }

    #[test]
    fn imbrication_limitee_quelle_que_soit_la_pile() {
        on_small_stack(|| {
            let message = limit("niveau d'imbrication d'une expression $((…))", 64);
            let nested = |opening: &str, closing: &str, count: usize| {
                format!("{}1{}", opening.repeat(count), closing.repeat(count))
            };
            for (opening, closing, expected) in [
                ("(", ")", "1"),
                ("-", "", "1"),
                ("1?", ":0", "1"),
                ("0?0:", "", "1"),
                ("1**", "", "1"),
            ] {
                // Les signes `-` se touchent : séparés, sinon ce sont des affectations.
                let opening = opening.replace('-', "- ");
                assert_eq!(value(&nested(&opening, closing, 64)), expected, "{opening}");
                assert_eq!(value(&nested(&opening, closing, 65)), message, "{opening}");
            }
            assert_eq!(value(&nested("(", ")", 2000)), message);
            // Une longue suite d'opérations n'est pas imbriquée.
            assert_eq!(value(&nested("1+", "", 2000)), "2001");
        });
    }

    #[test]
    fn evaluation_limitee_a_travers_les_variables() {
        on_small_stack(|| {
            let deep = |name: &str| format!("{}{name}{}", "(1+(".repeat(30), "))".repeat(30));
            let names = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];
            let next = names.iter().skip(1).chain(["1"].iter());
            let values: Values = names.into_iter().zip(next.map(|name| deep(name))).collect();
            assert_eq!(
                with("A", &values),
                limit(
                    "niveau d'imbrication de l'évaluation d'une expression $((…)) (variables comprises)",
                    256
                )
            );
        });
    }

    #[test]
    fn longueur_limitee() {
        let message = limit("nombre de caractères d'une expression $((…))", 4096);
        assert_eq!(value(&" ".repeat(4096)), "0");
        assert_eq!(value(&" ".repeat(4097)), message);
        let long = format!("{}1", " ".repeat(1_000_000));
        assert_eq!(with("W", &variables([("W", &long)])), message);
    }

    #[test]
    fn travail_limite_pour_une_expression_et_pour_une_ligne() {
        let sum = |name: &str, count| vec![name; count].join("+");
        let values = variables([("A", "1"), ("B", &sum("A", 1024)), ("C", &sum("B", 1024))]);
        let mut work = ArithmeticWork::default();
        assert_eq!(compute("B", &values, &mut work), Ok(1024));
        assert_eq!(
            with("C+C", &values),
            limit(
                "travail d'évaluation d'une expression $((…)) (caractères analysés, variables comprises)",
                65_536
            )
        );
        let line = (0..1000).find_map(|_| compute("B+B+B", &values, &mut work).err());
        assert_eq!(
            line.map(|error| error.to_string()),
            Some(limit(
                "travail d'évaluation des expressions $((…)) d'une ligne",
                1024 * 1024
            ))
        );
        // Mille calculs ordinaires tiennent dans une ligne.
        let mut work = ArithmeticWork::default();
        let values = variables([("n", "123456"), ("i", "1000")]);
        assert!((0..1000).all(|_| compute("n + i * 2 % 7", &values, &mut work).is_ok()));
    }
}

/// Motif où ce qui est entre apostrophes est protégé.
fn pattern(text: &str) -> PatternText {
    let mut pattern = PatternText::default();
    for (index, part) in text.split('\'').enumerate() {
        pattern.push(part, index % 2 == 1);
    }
    pattern
}

mod patterns {
    use super::*;

    fn matches(text: &str, candidate: &str) -> bool {
        Pattern::compile(&pattern(text)).matches(candidate)
    }

    #[test]
    fn etoile_point_d_interrogation_et_texte() {
        assert!(matches("*.log", "a.log"));
        assert!(!matches("*.log", "a.txt"));
        assert!(matches("a?c", "abc") && matches("a?c", "aéc") && matches("a?c", "a🔑c"));
        assert!(!matches("a?c", "ac"));
        assert!(matches("*a*b*c*", "xxaxxbxxcxx"));
        assert!(matches("a**", "a") && matches("", "") && !matches("", "a"));
    }

    #[test]
    fn ensembles_de_caracteres() {
        assert!(matches("[abc]x", "bx") && !matches("[a-c]", "d"));
        assert!(matches("[!a-c]", "d") && !matches("[^a-c]", "b"));
        assert!(matches("[é-ü]", "ê") && !matches("[é-ü]", "e"));
        // Un `]` en tête, un `-` au bord et des bornes inversées.
        assert!(matches("[]x]", "]") && matches("[!]x]", "a") && !matches("[!]x]", "]"));
        assert!(matches("[a-]", "-") && matches("[-a]", "-") && !matches("[c-a]", "b"));
        // Jamais fermé : un caractère comme un autre.
        assert!(matches("[ab", "[ab") && matches("[]", "[]") && matches("[!", "[!"));
        // Protégé, un caractère ne ferme ni ne nie rien.
        assert!(matches("['!'a]", "!") && matches("[a']'b]", "]"));
    }

    #[test]
    fn classes_de_caracteres() {
        assert!(matches("[[:digit:]][[:alpha:]]", "1z") && !matches("[[:alpha:]]", "é"));
        assert!(matches("[_[:upper:]-]", "-") && matches("[![:lower:]]", "A"));
        assert!(matches("[[:space:]]", "\u{a0}") && !matches("[[:space:]]", "\u{85}"));
        assert!(matches("[[:print:]]", "é") && matches("[[:cntrl:]]", "\u{7f}"));
        assert!(matches("[[:punct:]]", "~") && matches("[[:xdigit:]]", "F"));
        // Classe inconnue : l'ensemble finit au premier `]`.
        assert!(matches("[[:nom:]]", "n]") && !matches("[[:nom:]]", "n"));
    }

    #[test]
    fn caracteres_proteges() {
        assert!(matches("'*'", "*") && !matches("'*'", "a"));
        assert!(!pattern("'*'.txt").has_wildcard());
        assert!(pattern("*.txt").has_wildcard() && pattern("a[").has_wildcard());
    }

    #[test]
    fn etages_d_un_chemin() {
        let components = pattern("/a'*/b'*").path_components();
        assert_eq!(components, [pattern(""), pattern("a'*'"), pattern("'b'*")]);
        assert_eq!(pattern("a'b*'c").text(), "ab*c");
    }

    #[test]
    fn aucune_explosion_sur_un_motif_defavorable() {
        assert!(!matches(&("*a".repeat(30) + "b"), &"a".repeat(60)));
        let brackets = "[".repeat(4096);
        assert!(matches(&brackets, &brackets));
    }
}

mod removals {
    use super::*;

    fn all(value: &str, text: &str) -> [String; 4] {
        [
            Removal::ShortestPrefix,
            Removal::LongestPrefix,
            Removal::ShortestSuffix,
            Removal::LongestSuffix,
        ]
        .map(|removal| {
            let mut work = PatternWork::default();
            let rest = removal.apply(value, &pattern(text), &mut work);
            rest.map_or_else(|error| error.to_string(), str::to_owned)
        })
    }

    #[test]
    fn motifs_simples() {
        let name = "rapport.final.txt";
        assert_eq!(all(name, "*."), ["final.txt", "txt", name, name]);
        assert_eq!(all(name, ".*"), [name, name, "rapport.final", "rapport"]);
        assert_eq!(all(name, "*.txt"), ["", "", "rapport.final", ""]);
        assert_eq!(all("aXa", "a"), ["Xa", "Xa", "aX", "aX"]);
        assert_eq!(all("aXa", "a*"), ["Xa", "", "aX", ""]);
        assert_eq!(all("aéa", "*"), ["aéa", "", "aéa", ""]);
        assert_eq!(all("a*b", "a'*'"), ["b", "b", "a*b", "a*b"]);
        assert_eq!(all("abc", ""), ["abc"; 4]);
    }

    #[test]
    fn autres_motifs_aux_accents_et_emojis_entiers() {
        assert_eq!(
            all("éa🔑éb🔑", "*[é]"),
            ["a🔑éb🔑", "b🔑", "éa🔑éb🔑", "éa🔑éb🔑"]
        );
        assert_eq!(
            all("éa🔑éb🔑", "?"),
            ["a🔑éb🔑", "a🔑éb🔑", "éa🔑éb", "éa🔑éb"]
        );
        assert_eq!(all("a.b.c", "[.]*"), ["a.b.c", "a.b.c", "a.b", "a"]);
        assert_eq!(all("xaya", "x*a*"), ["ya", "", "", ""]);
    }

    #[test]
    fn valeur_et_comparaisons_limitees_pour_un_motif_quelconque() {
        let too_long = "bash: (CyberLab) nombre de caractères d'une valeur filtrée par ${…#…} ou ${…%…} limité à 4096";
        let zeros = |count| "0".repeat(count);
        assert_eq!(all(&zeros(4097), "*[z]"), [too_long; 4]);
        assert_eq!(all("0", &format!("[z]{}", zeros(4096))), [too_long; 4]);
        assert_eq!(all(&zeros(1000), "*[z]"), [zeros(1000).as_str(); 4]);
        // Un motif simple n'a pas de limite.
        assert_eq!(all(&zeros(1_000_000), "0*")[1], "");
        assert_eq!(all(&zeros(1_000_000), &zeros(1_000_000)), [""; 4]);

        let mut work = PatternWork::default();
        let mut filter = || {
            Removal::LongestPrefix
                .apply(&zeros(2000), &pattern("*[z]"), &mut work)
                .map(str::len)
        };
        let error = (0..1000).find_map(|_| filter().err()).unwrap();
        assert_eq!(
            error.to_string(),
            "bash: (CyberLab) nombre d'étapes de comparaison des motifs ${…#…} et ${…%…} d'une ligne limité à 16777216"
        );
    }
}
