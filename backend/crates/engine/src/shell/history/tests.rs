use super::{HINT, History};

fn history(entries: &[&str]) -> History {
    let mut history = History::default();
    for entry in entries {
        history.record((*entry).to_owned());
    }
    history
}

/// Ligne développée, ou message d'erreur.
fn expand(entries: &[&str], line: &str) -> String {
    match history(entries).expand(line) {
        Ok(expanded) => {
            assert_eq!(expanded.changed, expanded.line != line, "{line}");
            expanded.line
        }
        Err(error) => error.to_string(),
    }
}

const NOT_FOUND: &str = "bash: !: event not found";

#[test]
fn rappelle_une_ligne_entiere() {
    let entries = ["echo a", "echo b", "ls"];
    assert_eq!(expand(&entries, "!!"), "ls");
    assert_eq!(expand(&entries, "!1; !2"), "echo a; echo b");
    assert_eq!(expand(&entries, "!-2 x"), "echo b x");
    assert_eq!(expand(&entries, "!ech"), "echo b");
    for recall in ["!99", "!0", "!-0", "!-4", "!99999999999999999999", "!cat"] {
        assert_eq!(
            expand(&entries, recall),
            format!("bash: {recall}: event not found")
        );
    }
    assert_eq!(expand(&[], "!!"), "bash: !!: event not found");
}

#[test]
fn rappelle_le_dernier_mot() {
    assert_eq!(expand(&["ls -l notes"], "cat !$"), "cat notes");
    assert_eq!(expand(&["ls 'a b'"], "cat !$"), "cat 'a b'");
    assert_eq!(expand(&["ls 2>"], "cat !$"), "cat 2>");
    // Ligne illisible, ou sans mot : ce qui suit le dernier blanc.
    assert_eq!(expand(&["ls 'a é"], "cat !$"), "cat é");
    assert_eq!(expand(&["# a b "], "cat !$"), "cat b");
}

#[test]
fn un_point_d_exclamation_n_est_parfois_qu_un_caractere() {
    let entries = ["ls -l notes"];
    assert_eq!(
        expand(&entries, "echo '!!' \"!!\" \\!! ! != a!"),
        "echo '!!' \"ls -l notes\" \\!! ! != a!"
    );
    for line in [
        "[ ! -f x ]",
        "ls [!a]*.log; echo ${!HO*} $!x",
        "echo \"a!\" !(b) !\u{a0}",
        "echo 'é!a' \\é",
        "a\\",
    ] {
        assert_eq!(expand(&entries, line), line);
    }
    assert_eq!(expand(&entries, "echo [!a"), "bash: !a: event not found");
    assert_eq!(expand(&entries, "echo ${!a"), "bash: !a: event not found");
}

/// Relevé avec un vrai bash interactif : la ligne est refusée, jamais comprise autrement.
#[test]
fn devant_un_operateur_le_texte_cherche_est_vide() {
    for operator in ["&", ";", "|", ")", "<", ">"] {
        for line in [
            format!("echo a!{operator}b"),
            format!("echo \"a!{operator}b\""),
        ] {
            assert_eq!(
                expand(&["ls"], &line),
                format!("{NOT_FOUND}{HINT}"),
                "{line}"
            );
        }
        let line = format!("echo 'a!{operator}b'");
        assert_eq!(expand(&["ls"], &line), line);
    }
}

#[test]
fn devant_un_guillemet_le_texte_cherche_le_comprend() {
    for text in ["'b'", "`b`", "\"b\""] {
        let expected = format!("bash: !{text}: event not found");
        assert_eq!(expand(&["ls"], &format!("echo a!{text}")), expected);
    }
    assert_eq!(expand(&["ls"], "echo a!b'c'"), "bash: !b: event not found");
}

#[test]
fn conseil_entre_guillemets_doubles() {
    assert_eq!(
        expand(&["ls"], "echo \"Pixel!2024\""),
        "bash: !2024: event not found\n(CyberLab) hors apostrophes, « ! » rappelle une commande de l'historique : écris ce texte entre apostrophes ('…')."
    );
    assert_eq!(
        expand(&["ls"], "echo Pixel!2024"),
        "bash: !2024: event not found"
    );
}

#[test]
fn formes_qui_ne_sont_pas_simulees() {
    let form = "bash: (CyberLab) la forme « !: » de l'historique n'est pas simulée : seuls !!, !n, !-n, !texte et !$ le sont";
    assert_eq!(expand(&["ls"], "echo a!:b"), form);
    assert_eq!(
        expand(&["ls"], "echo \"Attention!: ok\""),
        format!("{form}{HINT}")
    );
    assert_eq!(
        expand(&["ls"], "!!:1"),
        "bash: (CyberLab) les désignateurs « !!:… » de l'historique ne sont pas simulés"
    );
    assert_eq!(expand(&["ls"], "!!: x"), "ls: x");
    assert_eq!(
        expand(&["ls"], "^a^b"),
        "bash: (CyberLab) la substitution rapide « ^ancien^nouveau » n'est pas simulée"
    );
}

/// La longueur est en unités UTF-16, comme celle d'une ligne tapée : un emoji en compte deux.
#[test]
fn ligne_developpee_limitee() {
    let limit = "bash: (CyberLab) nombre de caractères d'une ligne développée par l'historique limité à 500";
    let long = "🔑".repeat(125);
    assert_eq!(expand(&[&long], "!!!!"), long.repeat(2));
    assert_eq!(expand(&[&long], "!!!!a"), limit);
    // Une ligne sans rappel n'est pas de son ressort.
    let typed = "a".repeat(501);
    assert_eq!(expand(&[], &typed), typed);
}

#[test]
fn les_lignes_enregistrees_restent_telles_quelles() {
    let history = history(&["echo 'a!b'", "echo 'a!b'"]);
    assert_eq!(history.entries(), ["echo 'a!b'", "echo 'a!b'"]);
}
