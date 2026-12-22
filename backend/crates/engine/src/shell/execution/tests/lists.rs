use serde_json::json;

use super::{shown, terminal};
use crate::events::GameEvent;

#[test]
fn et_et_ou_selon_le_code_de_sortie_point_virgule_toujours() {
    let mut terminal = terminal();
    for (line, expected) in [
        ("false && echo non; echo oui", "oui\n"),
        ("false || echo secours", "secours\n"),
        ("true && echo a || echo b", "a\n"),
        ("false && echo a || echo b", "b\n"),
        ("true || echo a && echo b", "b\n"),
        ("cd /etc; pwd; cd; pwd", "/etc\n/home/recrue\n"),
    ] {
        assert_eq!(terminal.print(line), expected, "{line}");
    }
}

#[test]
fn le_code_de_la_ligne_est_celui_de_la_derniere_commande_executee() {
    let mut terminal = terminal();
    for (line, code) in [
        ("true; false", 1),
        ("false; true", 0),
        ("false && true", 1),
        ("true || false", 0),
        ("cat absent || true", 0),
    ] {
        assert_eq!(terminal.run(line).exit_code(), code, "{line}");
    }
    let output = terminal.run("cat absent; echo x");
    let error = "cat: absent: No such file or directory";
    assert_eq!(shown(&output), ("x\n", error, 0));
}

#[test]
fn seules_les_commandes_executees_sont_notees() {
    let mut terminal = terminal();
    terminal.run("false && whoami; pwd");
    let names: Vec<&GameEvent> = terminal.events().iter().collect();
    let expected = ["false", "pwd"].map(|name| GameEvent::CommandRun { name: name.into() });
    assert_eq!(names, expected.iter().collect::<Vec<_>>());
}

#[test]
fn un_tube_passe_la_sortie_a_la_commande_suivante() {
    let mut terminal = terminal();
    assert_eq!(terminal.print("echo a | cat | cat -n"), "     1\ta\n");
    assert_eq!(
        terminal.print("cat notes/todo.txt | cat - -"),
        "scanner\nvisiter\n"
    );
    // Chaque commande d'un tube a son sous-shell.
    let output = terminal.run("cd /tmp | cat; X=1 | cat; echo [$X]; pwd");
    assert_eq!(output.stdout(), "[]\n/home/recrue\n");
    assert_eq!(terminal.run("false | true").exit_code(), 0);
    assert_eq!(terminal.run("true | false").exit_code(), 1);
}

#[test]
fn les_erreurs_d_une_commande_s_affichent_avant_la_sortie_des_suivantes() {
    let mut terminal = terminal();
    let output = terminal.run("cat absent; echo x; echo y; cat z; cat w");
    let chunks = json!([
        { "stream": "stderr", "text": "cat: absent: No such file or directory" },
        { "stream": "stdout", "text": "x\ny\n" },
        { "stream": "stderr", "text": "cat: z: No such file or directory\ncat: w: No such file or directory" },
    ]);
    assert_eq!(json!(output)["chunks"], chunks);
}

#[test]
fn clear_efface_ce_qui_precede_a_l_ecran_seulement() {
    let mut terminal = terminal();
    let output = terminal.run("cat absent; echo a; clear; echo b");
    let json = json!(output);
    assert_eq!(json["clear"], true);
    assert_eq!(
        json["chunks"],
        json!([{ "stream": "stdout", "text": "b\n" }])
    );
    assert_eq!(output.stderr(), "");
    let sequence = "\u{1b}[H\u{1b}[2J\u{1b}[3J";
    assert_eq!(terminal.print("clear | cat"), sequence);
    assert!(!terminal.run("clear > f").clears_screen());
    assert_eq!(terminal.print("cat f"), sequence);
}

#[test]
fn une_boucle_parcourt_ses_mots_dans_le_shell_courant() {
    let mut terminal = terminal();
    for (line, expected) in [
        ("for i in 1 2 3; do echo n$i; done", "n1\nn2\nn3\n"),
        ("cd logs; for f in *.log; do cat $f; done; cd", "1\n2\n3\n"),
        (
            "for x in b a c; do echo $x; done | cat -n",
            "     1\tb\n     2\ta\n     3\tc\n",
        ),
        (
            "for a in 1 2; do for b in x y; do echo $a$b; done; done",
            "1x\n1y\n2x\n2y\n",
        ),
        ("for v in un deux; do :; done; echo $v", "deux\n"),
        ("for a in $VIDE; do echo jamais; done", ""),
    ] {
        assert_eq!(terminal.print(line), expected, "{line}");
    }
    assert_eq!(terminal.run("for a in 1; do false; done").exit_code(), 1);
    terminal.run("for x in 1 2; do echo $x; done > f");
    assert_eq!(terminal.print("cat f"), "1\n2\n");
}

#[test]
fn une_boucle_lit_l_entree_au_premier_tour_seulement() {
    let mut terminal = terminal();
    let line = "for i in 1 2; do cat; echo -$i; done < notes/todo.txt";
    assert_eq!(terminal.print(line), "scanner\nvisiter\n-1\n-2\n");
}
