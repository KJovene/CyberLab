use std::cell::Cell;
use std::collections::BTreeMap;

use super::arithmetic::{ArithmeticError, ArithmeticWork, evaluate};
use super::pattern::Pattern;
use super::pattern_text::{Nature, PatternText};
use super::removal::{PatternWork, Removal};
use crate::limits::LimitExceeded;
use crate::shell::SharedText;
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
        let lookup = |name: &str| {
            Ok(values
                .get(name)
                .map(|value| SharedText::from(value.as_str())))
        };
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
        let refuse = |_: &str| -> Result<Option<SharedText>, Stop> { Err(Stop::Refused) };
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
        let nature = if index % 2 == 1 {
            Nature::Protected
        } else {
            Nature::Open
        };
        pattern.push(part, nature);
    }
    pattern
}

mod patterns {
    use std::convert::Infallible;

    use super::*;
    use crate::shell::expansion::pattern::Examination;

    /// Travail signalé en plus des étapes.
    #[derive(Default)]
    struct Noted(u64);

    impl Examination for Noted {
        type Error = Infallible;

        fn step(&mut self) -> Result<(), Infallible> {
            Ok(())
        }

        fn note(&mut self, work: u64) {
            self.0 += work;
        }
    }

    fn matches(text: &str, candidate: &str) -> bool {
        let characters: Vec<char> = candidate.chars().collect();
        let Ok(pattern) = Pattern::compile(&pattern(text), &mut Noted::default());
        let Ok(matches) = pattern.matches(&characters, &mut Noted::default());
        matches
    }

    /// Chercher un caractère non ASCII demande une comparaison de plus chaque fois que l'ensemble double.
    #[test]
    fn un_grand_ensemble_signale_ses_comparaisons() {
        let comparisons = |count: usize, candidate: char| {
            let members: String = ('\u{100}'..).step_by(2).take(count).collect();
            let set = pattern(&format!("[{members}]"));
            let Ok(set) = Pattern::compile(&set, &mut Noted::default());
            let mut noted = Noted::default();
            let Ok(_) = set.matches(&[candidate], &mut noted);
            noted.0
        };
        assert_eq!(
            [1, 2, 1024].map(|count| comparisons(count, 'é')),
            [1, 2, 11]
        );
        assert_eq!(comparisons(1024, 'e'), 0);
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
        assert!(matches("[[:alpha:][[:digit:]", "[a[d") && matches("[[!a][b", "a[b"));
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
            let rest = removal.apply(value, &pattern(text), &mut work, &proceed);
            rest.map_or_else(|error| error.to_string(), str::to_owned)
        })
    }

    /// Point de passage d'un calcul que rien n'interrompt.
    fn proceed() -> Result<(), LimitExceeded> {
        Ok(())
    }

    /// Travail compté pour retirer de `value` le plus long préfixe qui correspond à `text`.
    fn cost(value: &str, text: &str) -> u64 {
        let mut work = PatternWork::default();
        let rest = Removal::LongestPrefix.apply(value, &pattern(text), &mut work, &proceed);
        assert!(rest.is_ok(), "{rest:?}");
        work.steps()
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
                .apply(&zeros(2000), &pattern("*[z]"), &mut work, &proceed)
                .map(str::len)
        };
        let error = (0..1000).find_map(|_| filter().err()).unwrap();
        assert_eq!(
            error.to_string(),
            "bash: (CyberLab) nombre d'étapes de comparaison des motifs ${…#…} et ${…%…} d'une ligne limité à 16777216"
        );
    }

    /// Chaque caractère du motif n'est examiné qu'un petit nombre de fois, même si aucun ensemble n'est fermé.
    #[test]
    fn preparer_un_motif_coute_sa_longueur() {
        for text in [
            "[".repeat(4096),
            "[!".repeat(2048),
            "[[:alpha:]".repeat(409),
            "[a-".repeat(1365),
            "[]".repeat(2048),
            "[[:".repeat(1365),
            "[a]".repeat(1365),
            format!("[{}]", "z".repeat(4094)),
        ] {
            let length = text.len() as u64;
            assert!(
                cost("", &text) <= 3 * length,
                "{} : {}",
                &text[..6],
                cost("", &text)
            );
        }
    }

    /// Un grand ensemble compte comme un petit : le travail réel d'une recherche est vérifié plus bas (`ranges`).
    #[test]
    fn la_taille_d_un_ensemble_ne_multiplie_pas_les_comparaisons() {
        let value = "a".repeat(1000);
        let small = cost(&value, "*[z]");
        for large in [
            "z".repeat(4000),
            ('\u{100}'..).step_by(2).take(4000).collect(),
        ] {
            assert!(cost(&value, &format!("*[{large}]")) <= small + 3 * 4000);
        }
    }

    #[test]
    fn une_interruption_arrete_un_retrait_en_cours() {
        #[derive(Debug, PartialEq)]
        enum Stop {
            Interrupted,
            Limit(LimitExceeded),
        }
        impl From<LimitExceeded> for Stop {
            fn from(limit: LimitExceeded) -> Self {
                Self::Limit(limit)
            }
        }
        let value = "a".repeat(4096);
        for text in ["*[z]", "[z]*"] {
            let passages = Cell::new(0);
            let interrupt = || {
                passages.set(passages.get() + 1);
                if passages.get() == 3 {
                    Err(Stop::Interrupted)
                } else {
                    Ok(())
                }
            };
            let mut work = PatternWork::default();
            let mut remove = |value: &str| {
                let removal = Removal::LongestPrefix;
                removal
                    .apply(value, &pattern(text), &mut work, &interrupt)
                    .map(str::len)
            };
            let stopped = (0..10).find_map(|_| remove(&value).err());
            assert_eq!(stopped, Some(Stop::Interrupted), "{text}");
            // Arrêt bien avant la limite de la ligne.
            assert!(work.steps() < 20_000, "{}", work.steps());
        }
    }
}

mod ranges {
    use std::cmp::Ordering;

    use super::*;
    use crate::shell::expansion::range_set::RangeSet;

    /// Valeur qui compte les comparaisons où elle sert.
    #[derive(Debug, Clone, Copy)]
    struct Counted<'c>(u32, &'c Cell<u64>);

    impl Ord for Counted<'_> {
        fn cmp(&self, other: &Self) -> Ordering {
            self.1.set(self.1.get() + 1);
            self.0.cmp(&other.0)
        }
    }
    impl PartialOrd for Counted<'_> {
        fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
            Some(self.cmp(other))
        }
    }
    impl PartialEq for Counted<'_> {
        fn eq(&self, other: &Self) -> bool {
            self.cmp(other) == Ordering::Equal
        }
    }
    impl Eq for Counted<'_> {}

    #[test]
    fn intervalles_melanges_inverses_ou_qui_se_recouvrent() {
        let ranges = [
            (20, 30),
            (1, 1),
            (25, 40),
            (9, 5),
            (50, 60),
            (52, 53),
            (1, 1),
        ];
        let set = RangeSet::new(ranges.to_vec());
        for value in 0..70 {
            let expected = ranges
                .iter()
                .any(|(first, last)| (first..=last).contains(&&value));
            assert_eq!(set.contains(value), expected, "{value}");
        }
        assert!(!RangeSet::new(vec![]).contains(0));
    }

    /// 4 000 intervalles séparés : une douzaine de comparaisons, pas 4 000.
    #[test]
    fn une_recherche_n_examine_que_quelques_intervalles() {
        let comparisons = Cell::new(0);
        let at = |value| Counted(value, &comparisons);
        let set = RangeSet::new((0..4000).map(|n| (at(4 * n), at(4 * n + 1))).collect());
        for value in 0..16_000 {
            comparisons.set(0);
            assert_eq!(set.contains(at(value)), value % 4 < 2);
            assert!(comparisons.get() <= 14, "{}", comparisons.get());
        }
    }
}
