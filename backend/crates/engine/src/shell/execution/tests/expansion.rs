use serde_json::json;

use super::{limit, shown, terminal};

#[test]
fn variables_guillemets_et_code_de_sortie() {
    let mut terminal = terminal();
    for (line, expected) in [
        ("X=1; echo $X ${X}b \"$X\" '$X'", "1 1b 1 $X\n"),
        ("false; echo $?; echo $?", "1\n0\n"),
        ("cat absent 2>/dev/null; echo $?", "1\n"),
        ("X=$(false); echo $?", "1\n"),
        ("X=$(true); echo $?", "0\n"),
        ("echo a $NOPE b", "a b\n"),
        ("printf '[%s]' \"$NOPE\" $NOPE; echo", "[]\n"),
        ("echo '$HOME' \\$x \"a$\" $", "$HOME $x a$ $\n"),
        ("X=abc; X+=def; echo $X", "abcdef\n"),
        ("echo $- ${#-} $# $0", "himBHs 6 0 bash\n"),
    ] {
        assert_eq!(terminal.print(line), expected, "{line}");
    }
}

#[test]
fn formes_des_parametres() {
    let mut terminal = terminal();
    for (line, expected) in [
        ("echo ${A:-defaut} ${A-x} ${#HOME}", "defaut x 12\n"),
        (
            "A=\"\"; echo \"[${A:-vide}] [${A-vide}] [${A:+plein}]\"",
            "[vide] [] []\n",
        ),
        ("echo ${B:=val}; echo $B", "val\nval\n"),
        (
            "F=rapport.final.txt; echo ${F%.txt} ${F%%.*} ${F#*.} ${F##*.}",
            "rapport.final rapport final.txt txt\n",
        ),
        ("echo ${C:-\"a  b\"} ${C:-a  b}", "a  b a b\n"),
        ("X=été; echo ${#X} ${X#é} ${X%?}", "3 té ét\n"),
        // La valeur est lue avant que le motif soit développé.
        ("unset X; echo [${X#${X:=a}}] $X", "[] a\n"),
        ("echo ${P:-${Q:-${R:-profond}}}", "profond\n"),
    ] {
        assert_eq!(terminal.print(line), expected, "{line}");
    }
}

#[test]
fn un_mot_impossible_a_developper_abandonne_la_ligne() {
    let mut terminal = terminal();
    let output = terminal.run("echo ${Z:?absent}; echo suite");
    assert_eq!(shown(&output), ("", "bash: Z: absent", 1));
    let output = terminal.run("echo x; echo ${a b}; echo apres");
    assert_eq!(output.exit_code(), 1);
    let chunks = json!([
        { "stream": "stdout", "text": "x\n" },
        { "stream": "stderr", "text": "bash: ${a b}: bad substitution" },
    ]);
    assert_eq!(json!(output)["chunks"], chunks);
    for line in [
        "echo ${HOME/a/b}",
        "echo ${HOME:1:2}",
        "echo ${!HOME}",
        "echo $RANDOM",
    ] {
        let output = terminal.run(line);
        assert!(output.stderr().starts_with("bash: (CyberLab)"), "{line}");
        assert_eq!(output.exit_code(), 1, "{line}");
    }
    assert_eq!(terminal.print("echo ${Z:?vide}; true; echo $?"), "");
    assert_eq!(terminal.print("echo $?"), "1\n");
}

#[test]
fn le_refus_d_un_nom_passe_avant_celui_de_la_forme() {
    let mut terminal = terminal();
    for (name, forms) in [
        ("RANDOM", ["${RANDOM:0:2}", "${RANDOM.}", "${RANDOM/x/y}"]),
        ("SRANDOM", ["${SRANDOM^^}", "${SRANDOM@Q}", "${SRANDOM x}"]),
    ] {
        let refusal = format!("bash: (CyberLab) ${name} n'est pas simulé");
        for form in forms {
            let output = terminal.run(&format!("echo {form}"));
            assert!(output.stderr().starts_with(&refusal), "{form}");
            assert_eq!(output.exit_code(), 1, "{form}");
        }
    }
    // Un nom simulé, ou une indirection : le refus de la forme.
    for form in ["${X:0:2}", "${@:1}", "${*:1}", "${!RANDOM}"] {
        let output = terminal.run(&format!("echo {form}"));
        let refusal = format!("bash: (CyberLab) la forme « {form} »");
        assert!(output.stderr().starts_with(&refusal), "{form}");
    }
}

#[test]
fn dans_un_sous_shell_seul_le_sous_shell_s_arrete() {
    let mut terminal = terminal();
    let output = terminal.run("echo a$(echo ${Z:?x}; echo jamais)b");
    assert_eq!(shown(&output), ("ab\n", "bash: Z: x", 0));
    let output = terminal.run("echo ${Z:?y} | cat; echo apres");
    assert_eq!(shown(&output), ("apres\n", "bash: Z: y", 0));
}

#[test]
fn decoupage_selon_ifs() {
    let mut terminal = terminal();
    terminal.run("L=\"a  b   c\"");
    assert_eq!(terminal.print("printf '<%s>' $L; echo"), "<a><b><c>\n");
    assert_eq!(terminal.print("printf '<%s>' \"$L\"; echo"), "<a  b   c>\n");
    let line = "IFS=,; L=x,y,,z; printf '<%s>' $L; echo";
    assert_eq!(terminal.print(line), "<x><y><><z>\n");
    assert_eq!(terminal.print("echo $'a\\tb\\n'c"), "a\tb\nc\n");
}

#[test]
fn substitutions_de_commande() {
    let mut terminal = terminal();
    for (line, expected) in [
        ("echo $(echo a   b)", "a b\n"),
        ("echo `whoami`", "recrue\n"),
        ("echo \"[$(printf 'a\\n\\n\\n')]\"", "[a]\n"),
        ("echo \"$(echo \"$(echo \"x y\")\")\"", "x y\n"),
        ("echo $(cd /tmp; pwd); pwd", "/tmp\n/home/recrue\n"),
        ("echo [$(Y=2; echo $Y)] [$Y]", "[2] []\n"),
    ] {
        assert_eq!(terminal.print(line), expected, "{line}");
    }
    let output = terminal.run("echo a; echo [$(cat absent)]");
    let chunks = json!([
        { "stream": "stdout", "text": "a\n" },
        { "stream": "stderr", "text": "cat: absent: No such file or directory" },
        { "stream": "stdout", "text": "[]\n" },
    ]);
    assert_eq!(json!(output)["chunks"], chunks);
}

#[test]
fn les_substitutions_s_imbriquent_huit_fois_au_plus() {
    let mut terminal = terminal();
    let nest = |n: usize| format!("{}x{}", "$(echo ".repeat(n), ")".repeat(n));
    assert_eq!(terminal.print(&format!("echo {}", nest(8))), "x\n");
    let output = terminal.run(&format!("echo avant; echo {}; echo apres", nest(9)));
    let message = limit("niveau d'imbrication des substitutions", 8);
    assert_eq!(shown(&output), ("avant\n", message.as_str(), 1));
}

#[test]
fn calculs() {
    let mut terminal = terminal();
    let line =
        "i=4; echo $((1+2*3)) $((i*2)) $(( (i+1) % 3 )) $((2**10)) $((-7/2)) $((i>3 && i<5))";
    assert_eq!(terminal.print(line), "7 8 2 1024 -3 1\n");
    let output = terminal.run("echo $((1/0)) || echo secours");
    assert_eq!(output.stdout(), "");
    assert!(output.stderr().contains("division by 0"));
    assert!(
        terminal
            .run("echo $((i++))")
            .stderr()
            .contains("(CyberLab)")
    );
}

#[test]
fn accolades_tilde_et_motifs() {
    let mut terminal = terminal();
    for (line, expected) in [
        ("echo {a,b}{1,2}", "a1 a2 b1 b2\n"),
        (
            "echo {1..5} {5..1..2} {a..c} {01..03} {-1..1}",
            "1 2 3 4 5 5 3 1 a b c 01 02 03 -1 0 1\n",
        ),
        (
            "echo x{a,{b,c}}y {} {a} '{a,b}' {a,b",
            "xay xby xcy {} {a} {a,b} {a,b\n",
        ),
        ("X=1; echo {$X,2}", "1 2\n"),
        (
            "echo ~ ~/notes \"~\" x~ ~root",
            "/home/recrue /home/recrue/notes ~ x~ /root\n",
        ),
        (
            "D=~/notes:~/x; echo $D",
            "/home/recrue/notes:/home/recrue/x\n",
        ),
        ("cat logs/*.log", "1\n2\n3\n"),
        (
            "cd logs; echo *.log ?.txt [ab].* [!a].log; cd",
            "a.log b.log c.txt a.log b.log b.log\n",
        ),
        ("echo *.inexistant", "*.inexistant\n"),
        ("echo logs/'*'.log \"logs/*\"", "logs/*.log logs/*\n"),
        ("echo logs/.*", "logs/.cache.log\n"),
        ("echo /home/*/logs", "/home/recrue/logs\n"),
        ("echo n*/", "notes/\n"),
        ("echo t/*/x", "t/a/x t/a-b/x\n"),
    ] {
        assert_eq!(terminal.print(line), expected, "{line}");
    }
    let output = terminal.run("echo {1..5000}");
    let message = limit("nombre de mots produits par les accolades", 1000);
    assert_eq!(shown(&output), ("", message.as_str(), 1));
}

#[test]
fn affectations_de_gauche_a_droite_seules_ou_devant_une_commande() {
    let mut terminal = terminal();
    assert_eq!(terminal.print("X=old; X=1 Y=$X; echo $Y"), "1\n");
    let line = "X=old; X=2 Y=$X env | cat -n | cat > /dev/null; X=2 Y=$X env > e; echo $X";
    assert_eq!(terminal.print(line), "old\n");
    assert!(terminal.print("cat e").ends_with("X=2\nY=2\n"));
    assert_eq!(terminal.print("A=1 env > e; echo [$A]"), "[]\n");
    assert_eq!(terminal.print("echo a > f; A=$(echo x)"), "");
}
