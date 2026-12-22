//! Scripts : `bash f`, `./f`, `bash -c`, `source f` ; tests portés de `script.test.ts`.

use super::{limit, shown};
use crate::events::GameEvent;
use crate::limits::Interruption;
use crate::testing::{Countdown, Terminal, player_machine, web_server};
use crate::world::NodeAttributes;

const PLAIN: u32 = 0o644;
const EXECUTABLE: u32 = 0o755;
const HELP: &str = "(CyberLab) Tape « help » pour voir les commandes disponibles.";

/// Terminal du joueur avec des fichiers à lui : chemin depuis son dossier (ou absolu), droits et texte.
fn with_files(files: &[(&str, u32, &str)]) -> Terminal {
    let mut machine = player_machine().directory("/home/recrue/notes");
    for (name, mode, text) in files {
        let path = if name.starts_with('/') {
            (*name).to_owned()
        } else {
            format!("/home/recrue/{name}")
        };
        machine = machine
            .file(&path, *text)
            .attributes(&path, NodeAttributes::default().mode(*mode));
    }
    Terminal::on(machine, web_server())
}

fn with_scripts(scripts: &[(&str, &str)]) -> Terminal {
    let files: Vec<_> = scripts.iter().map(|(n, t)| (*n, PLAIN, *t)).collect();
    with_files(&files)
}

/// `script_run` et `script_ended` d'un script du joueur, et chaque fichier créé, dans l'ordre.
fn marks(terminal: &Terminal) -> Vec<String> {
    let events = terminal.events().iter();
    let marks = events.filter_map(|event| match event {
        GameEvent::ScriptRun { path, .. } => Some(format!("début {path}")),
        GameEvent::ScriptEnded { path, .. } => Some(format!("fin {path}")),
        GameEvent::FileCreated { path, .. } => Some(format!("créé {path}")),
        _ => None,
    });
    marks.collect()
}

mod running {
    use super::*;

    #[test]
    fn bash_et_sh_executent_un_script() {
        let mut terminal = with_scripts(&[
            ("hosts", "un\ndeux\n"),
            (
                "s.sh",
                "for h in $(cat hosts); do [ $h = un ] && echo \"$h ok\"; done\n",
            ),
        ]);
        for line in [
            "bash s.sh",
            "sh s.sh",
            "bash -- s.sh",
            "/bin/bash s.sh",
            "/usr/bin/sh s.sh",
        ] {
            assert_eq!(shown(&terminal.run(line)), ("un ok\n", "", 1), "{line}");
        }
    }

    #[test]
    fn un_script_lance_par_son_chemin_doit_etre_executable() {
        let mut terminal = with_files(&[
            ("s.sh", PLAIN, "#!/bin/bash\necho bonjour\n"),
            ("x.sh", EXECUTABLE, "#!/bin/bash\necho bonjour\n"),
        ]);
        let denied = "bash: ./s.sh: Permission denied";
        assert_eq!(shown(&terminal.run("./s.sh")), ("", denied, 126));
        assert_eq!(terminal.print("bash s.sh"), "bonjour\n");
        for line in ["./x.sh", "/home/recrue/x.sh", "cd /tmp; ~/x.sh"] {
            assert_eq!(shown(&terminal.run(line)), ("bonjour\n", "", 0), "{line}");
        }
    }

    #[test]
    fn un_script_illisible_a_les_messages_et_les_codes_de_bash() {
        let mut terminal = with_files(&[
            ("bin", EXECUTABLE, "\u{7f}ELF..."),
            ("nul", EXECUTABLE, "echo a\0"),
            ("gros", EXECUTABLE, &"#".repeat(100_001)),
        ]);
        let long = "(CyberLab) script trop long (100000 caractères au plus)";
        for (line, message, code) in [
            (
                "./absent.sh",
                "bash: ./absent.sh: No such file or directory",
                127,
            ),
            (
                "bash absent.sh",
                "bash: absent.sh: No such file or directory",
                127,
            ),
            (
                "sh absent.sh",
                "sh: absent.sh: No such file or directory",
                127,
            ),
            (
                "source absent",
                "bash: absent: No such file or directory",
                1,
            ),
            ("bash notes", "bash: notes: Is a directory", 126),
            ("source notes", "bash: source: notes: is a directory", 1),
            ("bash gros/", "bash: gros/: Not a directory", 126),
            (
                "bash /etc/shadow",
                "bash: /etc/shadow: Permission denied",
                126,
            ),
            (". /etc/shadow", "bash: /etc/shadow: Permission denied", 1),
            ("bash bin", "bash: bin: cannot execute binary file", 126),
            (
                "./nul",
                "bash: ./nul: cannot execute binary file: Exec format error",
                126,
            ),
            ("bash gros", &format!("bash: gros: {long}"), 126),
            ("./gros", &format!("bash: ./gros: {long}"), 126),
        ] {
            assert_eq!(terminal.fail(line), (message.to_owned(), code), "{line}");
        }
    }

    #[test]
    fn l_interpreteur_ecrit_dans_le_script_doit_etre_bash_ou_sh() {
        let mut terminal = with_files(&[
            ("a.sh", EXECUTABLE, "#!/bin/sh\necho sh\n"),
            ("b.sh", EXECUTABLE, "#! /usr/bin/env  bash \necho env\n"),
            ("c.py", EXECUTABLE, "#!/usr/bin/python3\nprint('x')\n"),
            ("d.sh", EXECUTABLE, "echo sans\n"),
            ("e.sh", EXECUTABLE, "#!/bin/bash -e\necho hi\n"),
            ("f.sh", EXECUTABLE, "#!/usr/bin/env sh -x\necho hi\n"),
        ]);
        for (line, output) in [
            ("./a.sh", "sh\n"),
            ("./b.sh", "env\n"),
            ("./d.sh", "sans\n"),
        ] {
            assert_eq!(terminal.print(line), output, "{line}");
        }
        for (line, message) in [
            (
                "./c.py",
                "bash: ./c.py: (CyberLab) l'interpréteur « /usr/bin/python3 » n'est pas simulé : seuls #!/bin/bash et #!/bin/sh le sont.",
            ),
            (
                "./e.sh",
                "bash: ./e.sh: (CyberLab) les options de l'interpréteur (« #!/bin/bash -e ») ne sont pas simulées : écris #!/bin/bash seul.",
            ),
            (
                "./f.sh",
                "bash: ./f.sh: (CyberLab) les options de l'interpréteur (« #!/usr/bin/env sh -x ») ne sont pas simulées : écris #!/usr/bin/env sh seul.",
            ),
        ] {
            assert_eq!(terminal.fail(line), (message.to_owned(), 126), "{line}");
        }
        assert_eq!(terminal.print("bash e.sh"), "hi\n");
    }

    #[test]
    fn un_script_recoit_ses_arguments() {
        let text = "echo \"$0|$1|$2|$#\"\nfor a in \"$@\"; do echo \"[$a]\"; done\nfor a in $*; do echo \"<$a>\"; done\necho \"$*\"\n";
        let mut terminal = with_files(&[("a.sh", EXECUTABLE, text)]);
        assert_eq!(
            terminal.print("bash a.sh x \"y z\""),
            "a.sh|x|y z|2\n[x]\n[y z]\n<x>\n<y>\n<z>\nx y z\n"
        );
        assert_eq!(terminal.print("./a.sh"), "./a.sh|||0\n\n");
        let line = "bash -c 'echo $0 a reçu $1' test bonjour";
        assert_eq!(terminal.print(line), "test a reçu bonjour\n");
        assert_eq!(terminal.print("bash -c 'echo $0 $#'"), "bash 0\n");
    }

    #[test]
    fn rien_ne_ressort_d_un_script_que_sa_sortie_et_son_code() {
        let mut terminal = with_scripts(&[(
            "v.sh",
            "X=1\ncd /tmp\numask 077\necho \"[$X] $(pwd)\"\nfalse\n",
        )]);
        assert_eq!(
            terminal.print("bash v.sh; echo \"$? [$X] $(pwd) $(umask)\""),
            "[1] /tmp\n1 [] /home/recrue 0022\n"
        );
    }

    #[test]
    fn un_script_ne_voit_que_les_variables_exportees() {
        let mut terminal = with_scripts(&[("show.sh", "echo \"[$Y] $?\"\n")]);
        assert_eq!(terminal.print("Y=2; false; bash show.sh"), "[] 0\n");
        assert_eq!(terminal.print("export Y; bash show.sh"), "[2] 0\n");
        assert_eq!(
            terminal.print("Z=3 bash show.sh; Y=4 bash show.sh; echo $Y"),
            "[2] 0\n[4] 0\n2\n"
        );
    }

    #[test]
    fn source_execute_dans_le_shell_courant() {
        let mut terminal = with_scripts(&[
            ("v.sh", "X=1\ncd /tmp\necho \"arg:$1\"\n"),
            ("deux.sh", "echo \"$0 $1 $#\"\n. deux.sh x y\n"),
        ]);
        assert_eq!(
            terminal.print("source v.sh a; echo $X; pwd"),
            "arg:a\n1\n/tmp\n"
        );
        terminal.run("cd; unset X");
        assert_eq!(terminal.print(". ./v.sh; echo $X; pwd"), "arg:\n1\n/tmp\n");
        for name in ["source", "."] {
            let usage = format!(
                "bash: {name}: filename argument required\n{name}: usage: {name} filename [arguments]"
            );
            assert_eq!(terminal.fail(name), (usage, 2));
        }
    }

    /// Sans argument, `$1` et `$#` restent ceux de l'appelant.
    #[test]
    fn un_fichier_lu_sans_argument_voit_ceux_de_l_appelant() {
        let mut terminal = with_scripts(&[
            ("lu.sh", "echo \"$0 $1 $#\"\n"),
            (
                "a.sh",
                "source lu.sh\n. -- lu.sh x y z\necho \"$1 $#\"\nbash lu.sh\n",
            ),
        ]);
        assert_eq!(
            terminal.print("bash a.sh un deux"),
            "a.sh un 2\na.sh x 3\nun 2\nlu.sh  0\n"
        );
        assert_eq!(terminal.print("source lu.sh"), "bash  0\n");
    }

    #[test]
    fn un_script_s_ecrit_sur_plusieurs_lignes() {
        let text = "#!/bin/bash\n# commentaire\n\nfor i in 1 2 \\\n  3; do\n  echo \"n$i\"   # fin\ndone\necho \\\n  fin\n";
        let mut terminal = with_scripts(&[("m.sh", text)]);
        assert_eq!(
            shown(&terminal.run("bash m.sh")),
            ("n1\nn2\nn3\nfin\n", "", 0)
        );
    }

    #[test]
    fn un_script_lit_et_ecrit_ou_sa_commande_le_dit() {
        let mut terminal = with_scripts(&[
            ("o.sh", "echo un\necho deux >&2\necho trois\n"),
            ("in.sh", "cat -n\ncat -n\n"),
            ("hotes", "a\nb\n"),
        ]);
        let print = "bash o.sh > out 2>/dev/null; cat out";
        assert_eq!(terminal.print(print), "un\ntrois\n");
        assert_eq!(terminal.print("bash o.sh 2>&1 | cat"), "un\ndeux\ntrois\n");
        // Seule la première commande lit l'entrée du script.
        assert_eq!(terminal.print("echo abc | bash in.sh"), "     1\tabc\n");
        let two = "     1\ta\n     2\tb\n";
        assert_eq!(terminal.print("bash in.sh < hotes"), two);
        assert_eq!(terminal.run("bash o.sh > nope/x").exit_code(), 1);
    }

    #[test]
    fn un_script_se_lit_aussi_sur_l_entree_standard() {
        let mut terminal = with_scripts(&[("ri.sh", "echo un $1\nfoo\n")]);
        for (line, name) in [
            ("bash - < ri.sh", "bash"),
            ("bash < ri.sh", "bash"),
            ("cat ri.sh | bash", "bash"),
            ("cat ri.sh | sh -", "sh"),
        ] {
            let message = format!("{name}: line 2: foo: command not found\n{HELP}");
            assert_eq!(
                shown(&terminal.run(line)),
                ("un\n", message.as_str(), 127),
                "{line}"
            );
        }
        assert_eq!(terminal.print("echo 'echo $1' | bash - a"), "a\n");
        // Le script a déjà tout lu : ses commandes n'ont plus d'entrée.
        assert_eq!(terminal.print("echo 'cat; echo fin' | bash"), "fin\n");
        for name in ["bash", "sh"] {
            let message = format!(
                "(CyberLab) un {name} interactif imbriqué n'est pas simulé : pour lancer un script, tape « {name} fichier.sh »."
            );
            for line in [name.to_owned(), format!("{name} -")] {
                assert_eq!(terminal.fail(&line), (message.clone(), 2), "{line}");
            }
            let nested = format!("bash -c {name}");
            let situated = format!("bash: line 1: {message}");
            assert_eq!(terminal.fail(&nested), (situated, 2));
        }
    }

    #[test]
    fn les_autres_formes_de_bash_sont_expliquees() {
        let mut terminal = with_scripts(&[("a.sh", "echo a\n")]);
        assert_eq!(
            terminal.fail("bash -c"),
            ("bash: -c: option requires an argument".into(), 2)
        );
        let (message, code) = terminal.fail("bash -x a.sh");
        assert!(message.starts_with("bash: option '-x' non simulée"));
        assert_eq!(code, 2);
        let help = terminal.print("bash --help");
        assert!(help.contains("Exécute un script"), "{help}");
        assert!(terminal.print("source --help").contains("shell courant"));
        assert_eq!(terminal.print("bash -c ''; echo $?"), "0\n");
    }
}

mod errors {
    use super::*;

    #[test]
    fn une_erreur_dit_sa_ligne_dans_le_script() {
        let text = "echo a\nfoo\ncd /absent\nfor i in 1; do\n  bar\ndone\necho $(\n\nbaz)\necho x \\\n > nope/x\n";
        let mut terminal = with_files(&[("x.sh", EXECUTABLE, text)]);
        let output = terminal.run("./x.sh");
        let expected = [
            "./x.sh: line 2: foo: command not found",
            HELP,
            "./x.sh: line 3: cd: /absent: No such file or directory",
            "./x.sh: line 5: bar: command not found",
            HELP,
            // Dans `$(…)`, le numéro est celui de la commande qui le contient.
            "./x.sh: line 7: baz: command not found",
            HELP,
            "./x.sh: line 10: nope/x: No such file or directory",
        ];
        assert_eq!(output.stdout(), "a\n\n");
        assert_eq!(output.stderr(), expected.join("\n"));
        // Lu par source à l'invite, un script garde les messages de bash.
        let output = terminal.run("source x.sh");
        assert!(output.stderr().starts_with("bash: foo: command not found"));
        // Lu par un script, il donne son nom.
        let output = terminal.run("bash -c 'true; source x.sh'");
        assert!(output.stderr().starts_with("x.sh: line 2: foo: command"));
    }

    #[test]
    fn un_message_de_cyberlab_dit_aussi_sa_ligne() {
        let mut terminal = with_scripts(&[("u.sh", "echo a\necho 1 >&3\necho b\n")]);
        let output = terminal.run("bash u.sh");
        let message = "u.sh: line 2: (CyberLab) la redirection « >&3 » n'est pas simulée.";
        assert_eq!(shown(&output), ("a\nb\n", message, 0));
    }

    #[test]
    fn une_erreur_de_syntaxe_arrete_le_script_a_sa_ligne() {
        for (text, message) in [
            (
                "echo a\necho )\necho b\n",
                "x.sh: line 2: syntax error near unexpected token `)'\nx.sh: line 2: `echo )'",
            ),
            (
                "echo a\necho \"b\necho c\n",
                "x.sh: line 2: unexpected EOF while looking for matching `\"'",
            ),
            (
                "echo a\nfor i in 1; do\necho b\n",
                "x.sh: line 4: syntax error: unexpected end of file",
            ),
            (
                "echo a\nif true; then echo b; fi\necho c\n",
                "x.sh: line 2: (CyberLab) le mot-clé « if » n'est pas simulé.",
            ),
            (
                "echo a\nsalut() {\n  echo x\n}\n",
                "x.sh: line 2: (CyberLab) les fonctions ne sont pas simulées.",
            ),
        ] {
            let mut terminal = with_scripts(&[("x.sh", text)]);
            let output = terminal.run("bash x.sh; echo code $?");
            assert_eq!(shown(&output), ("a\ncode 2\n", message, 0), "{text}");
            // À l'invite, source garde « bash: » devant le nom du fichier.
            let output = terminal.run("source x.sh");
            assert_eq!(
                output.stderr().lines().next(),
                message
                    .lines()
                    .next()
                    .map(|m| format!("bash: {m}"))
                    .as_deref()
            );
        }
    }

    #[test]
    fn un_developpement_impossible_arrete_le_script_pas_la_ligne() {
        let mut terminal = with_scripts(&[("u.sh", "echo a\necho ${X?vide}\necho b\n")]);
        let output = terminal.run("bash u.sh; echo apres $?");
        assert_eq!(shown(&output), ("a\napres 1\n", "u.sh: line 2: X: vide", 0));
        let output = terminal.run("source u.sh; echo apres $?");
        assert_eq!(shown(&output), ("a\napres 1\n", "bash: X: vide", 0));
    }

    #[test]
    fn une_commande_qui_change_le_deroulement_arrete_le_script() {
        let mut terminal = with_scripts(&[
            ("se.sh", "echo a\nset -e\nfalse\necho after\n"),
            ("sh2.sh", "echo $1\nshift > cree\necho $1\n"),
            ("r.sh", "read x | cat\necho got $x\n"),
        ]);
        let stopped = |place: &str, command: &str| {
            format!(
                "{place}(CyberLab) « {command} » n'est pas simulé dans un script : le script s'arrête."
            )
        };
        for (line, output, message) in [
            (
                "bash se.sh; echo $?",
                "a\n2\n",
                stopped("se.sh: line 2: ", "set -e"),
            ),
            (
                "bash sh2.sh a b; echo $?",
                "a\n2\n",
                stopped("sh2.sh: line 2: ", "shift"),
            ),
            (
                "echo hi | bash r.sh; echo suite",
                "suite\n",
                stopped("r.sh: line 1: ", "read"),
            ),
            (
                "source se.sh; echo suite",
                "a\nsuite\n",
                stopped("", "set -e"),
            ),
            (
                "bash -c 'echo $(shift; echo x) y'; echo $?",
                "2\n",
                stopped("bash: line 1: ", "shift"),
            ),
        ] {
            assert_eq!(
                shown(&terminal.run(line)),
                (output, message.as_str(), 0),
                "{line}"
            );
        }
        assert!(
            terminal
                .files()
                .stat("/home/recrue/cree", &crate::vfs::Credentials::root())
                .is_err()
        );
        // À l'invite, rien ne change ; `set` seul n'arrête pas un script.
        assert!(
            terminal
                .run("shift")
                .stderr()
                .starts_with("bash: shift: command not found")
        );
        assert_eq!(terminal.print("bash -c 'set; echo suite'"), "suite\n");
    }

    #[test]
    fn une_commande_pas_encore_portee_arrete_toute_la_ligne_meme_dans_un_script() {
        let mut terminal = with_scripts(&[("l.sh", "echo a\nls\necho b\n")]);
        let output = terminal.run("bash l.sh; echo jamais");
        let message = "(CyberLab) pas encore porté : la commande « ls »";
        assert_eq!(shown(&output), ("a\n", message, 1));
        // La suite de la référence manque : rien ne dit que le script est fini.
        assert_eq!(marks(&terminal), ["début /home/recrue/l.sh"]);
    }
}

mod events {
    use super::*;

    #[test]
    fn chaque_script_lu_dans_un_fichier_note_son_debut_et_sa_fin() {
        let mut terminal = with_files(&[
            ("in.sh", EXECUTABLE, "echo x > /tmp/in\n"),
            ("out.sh", EXECUTABLE, "bash in.sh\necho y > /tmp/out\n"),
            ("bad.sh", PLAIN, "echo a\nfor x in; do\n"),
        ]);
        terminal.run("./out.sh; echo z > /tmp/z");
        assert_eq!(
            marks(&terminal),
            [
                "début /home/recrue/out.sh",
                "début /home/recrue/in.sh",
                "créé /tmp/in",
                "fin /home/recrue/in.sh",
                "créé /tmp/out",
                "fin /home/recrue/out.sh",
                "créé /tmp/z",
            ]
        );
        let ended = GameEvent::ScriptEnded {
            host: "10.10.0.2".into(),
            path: "/home/recrue/bad.sh".into(),
            user: "recrue".into(),
        };
        // Une erreur, `source` : la fin est toujours notée.
        for line in ["bash bad.sh", "source bad.sh"] {
            terminal.run(line);
            assert_eq!(terminal.events().last(), Some(&ended), "{line}");
        }
        let before = marks(&terminal).len();
        terminal.run("bash -c 'echo a'; bash < in.sh; bash absent; ./bad.sh");
        assert_eq!(marks(&terminal).len(), before, "pas des fichiers de script");
    }

    #[test]
    fn la_fin_est_notee_meme_quand_une_limite_arrete_la_ligne() {
        let mut terminal = with_scripts(&[("l.sh", "for i in {1..1001}; do :; done\n")]);
        terminal.run("bash l.sh");
        assert_eq!(
            marks(&terminal),
            ["début /home/recrue/l.sh", "fin /home/recrue/l.sh"]
        );
    }
}

mod limits {
    use super::*;
    use crate::limits::Budget;

    const DEPTH: &str = "niveau d'imbrication des scripts (bash, ./script, source)";
    const NESTING: &str =
        "niveau d'imbrication (scripts, bash -c, source, $(…), for, xargs, find -exec)";

    #[test]
    fn un_script_qui_se_lance_lui_meme_s_arrete_a_8_niveaux() {
        let mut terminal = with_files(&[
            ("a.sh", EXECUTABLE, "echo tour\n./a.sh\necho jamais\n"),
            ("b.sh", PLAIN, "source b.sh\n"),
            ("c.sh", PLAIN, "bash < c.sh\n"),
        ]);
        let message = limit(DEPTH, 8);
        let output = terminal.run("./a.sh; echo suite");
        assert_eq!(
            shown(&output),
            ("tour\n".repeat(8).as_str(), message.as_str(), 1)
        );
        for line in [
            "source b.sh",
            "bash c.sh",
            "export X='bash -c \"$X\"'; bash -c \"$X\"; echo jamais",
            "export X='echo $(sh -c \"$X\")'; bash -c \"$X\"; echo jamais",
        ] {
            assert_eq!(
                shown(&terminal.run(line)),
                ("", message.as_str(), 1),
                "{line}"
            );
        }
        assert_eq!(terminal.print("echo vivant"), "vivant\n");
    }

    #[test]
    fn scripts_boucles_et_substitutions_partagent_64_niveaux() {
        let nest = |inner: &str| {
            let (opening, closing) = ("for a in b; do ".repeat(30), "; done".repeat(30));
            format!("{opening}{inner}{closing}\n")
        };
        let mut terminal = with_scripts(&[
            ("k.sh", &nest("echo $(source k.sh)")),
            ("m.sh", &nest("bash -c 'bash m.sh'")),
        ]);
        let message = limit(NESTING, 64);
        for line in [
            "bash k.sh",
            "bash m.sh",
            "echo $(echo $(echo $(bash k.sh)))",
        ] {
            assert_eq!(
                shown(&terminal.run(line)),
                ("", message.as_str(), 1),
                "{line}"
            );
        }
    }

    #[test]
    fn les_commandes_des_scripts_sont_comptees_pour_toute_la_ligne() {
        let mut terminal = with_scripts(&[
            ("feuille.sh", &"true\n".repeat(200)),
            ("arbre.sh", &"bash feuille.sh\n".repeat(200)),
        ]);
        let message = limit("nombre de commandes exécutées par les scripts", 10_000);
        let output = terminal.run("bash arbre.sh; echo suite");
        assert_eq!(shown(&output), ("", message.as_str(), 1));
        // 49 fois 201 commandes, sur deux lignes ou sur une seule.
        let line = "for i in {1..49}; do bash feuille.sh; done; echo fini";
        for _ in 0..2 {
            assert_eq!(terminal.print(line), "fini\n");
        }
    }

    #[test]
    fn les_tours_de_boucle_d_un_script_comptent_avec_ceux_de_la_ligne() {
        let mut terminal = with_scripts(&[("l.sh", "for i in {1..600}; do :; done\n")]);
        let message = limit("nombre d'itérations de boucle", 1000);
        assert_eq!(terminal.run("bash l.sh; bash l.sh").stderr(), message);
        let budget: &dyn Budget = &Countdown::new(50);
        assert_eq!(
            terminal.run_within("bash l.sh", budget),
            Err(Interruption::Budget)
        );
    }

    #[test]
    fn lire_des_scripts_en_boucle_epuise_le_travail_de_la_ligne() {
        let text = format!("{}true\n", format!("{}\n", "#".repeat(999)).repeat(99));
        let mut terminal = with_scripts(&[("b.sh", &text), ("a.sh", &"bash b.sh\n".repeat(9_999))]);
        let message = "bash: (CyberLab) arrêt : plus de 100000 fichiers parcourus ou commandes lancées sur cette ligne.";
        let output = terminal.run("bash a.sh; echo fin");
        assert_eq!(shown(&output), ("", message, 1));
        assert_eq!(terminal.print("bash b.sh; echo fin"), "fin\n");
    }

    /// Une valeur mise de côté par `X=1 source f` compte pendant tout le script.
    #[test]
    fn une_valeur_mise_de_cote_compte_pendant_le_script() {
        let mut terminal = with_scripts(&[("f.sh", "for i in {1..8}; do Z+=$Y; done\n")]);
        terminal.run("Y=$(printf '%01000000d' 0); for i in {1..9}; do X+=$Y; done");
        let message = limit(
            "nombre d'octets occupés par les variables",
            16 * 1024 * 1024,
        );
        assert_eq!(
            shown(&terminal.run("X=1 source f.sh; echo jamais")),
            ("", message.as_str(), 1)
        );
        assert_eq!(terminal.print("echo ${#X}"), "9000000\n");
    }

    /// Le nom d'un script revient dans chacun de ses messages : il y est coupé.
    #[test]
    fn un_nom_demesure_ne_gonfle_pas_les_messages() {
        let mut terminal = with_scripts(&[]);
        terminal.run("X=$(printf '%01000000d' 0)");
        let output = terminal.run("bash -c 'export 1 2 3 4 5' $X");
        assert!(
            output.stderr().len() < 5 * 4200,
            "{}",
            output.stderr().len()
        );
    }
}
