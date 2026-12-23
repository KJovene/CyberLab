use super::{CommandContext, CommandRegistry, CommandResult};
use crate::events::GameEvent;
use crate::limits::Interruption;
use crate::testing::{
    Countdown, FakeCommand, NO_PASSWORD, Terminal, player_machine, shared_machine, web_server,
};

/// Pages de `man` et de `--help` du moteur TypeScript.
const MANUAL_PAGES: &str = include_str!("testdata/manual_pages.txt");

#[test]
fn les_pages_de_manuel_sont_celles_du_moteur_typescript() {
    let registry = CommandRegistry::with_defaults();
    let mut pages = String::new();
    for name in [
        "cat", "cd", "clear", "curl", "echo", "env", "export", "false", "hint", "history", "id",
        "nmap", "printf", "pwd", "set", "submit", "test", "true", "type", "umask", "unset",
        "which", "whoami", ":", "[", "bash", "sh", "source", ".", "su", "sudo", "exit", "ps",
        "kill",
    ] {
        let command = registry.get(name).unwrap();
        assert_eq!(command.name(), name);
        let (manual, summary) = (command.manual(), command.summary());
        pages += &format!("=== {name}\n{}", manual.page(name, summary));
        let help = if super::programs::is_builtin(name) {
            manual.builtin_help(name, summary)
        } else {
            manual.short_help(name, summary)
        };
        pages += &format!("=== {name} --help\n{help}");
    }
    assert_eq!(pages, MANUAL_PAGES);
}

#[test]
fn une_commande_existante_mais_pas_portee_se_distingue_d_une_inconnue() {
    let mut registry = CommandRegistry::with_defaults();
    let is_unported = |registry: &CommandRegistry, name| registry.unported(name) == Some(name);
    assert!(is_unported(&registry, "ls") && is_unported(&registry, "sort"));
    assert!(!is_unported(&registry, "cat") && !is_unported(&registry, "nmpa"));
    registry.register(Box::new(FakeCommand {
        name: "sort",
        run: |_| Ok(CommandResult::success("")),
    }));
    assert!(!is_unported(&registry, "sort") && registry.get("sort").is_some());
}

/// `cd dossier` : le dossier est donné par son chemin absolu.
const CD: FakeCommand = FakeCommand {
    name: "cd",
    run: |context| {
        context.change_directory(context.arguments()[0].clone(), 0);
        Ok(CommandResult::success(""))
    },
};

/// `lance commande argument…` : affiche entre crochets la sortie de la commande, et rend son code.
const LAUNCH: FakeCommand = FakeCommand {
    name: "lance",
    run: |context| {
        let (name, arguments) = context.arguments().split_first().unwrap();
        let Some(result) = context.run_command(name, arguments)? else {
            return Ok(CommandResult::failure(format!("{name} : introuvable"), 127));
        };
        let output = format!("[{}]", result.stdout());
        let code = result.exit_code();
        Ok(CommandResult::new(output, result.stderr(), code))
    },
};

fn started(name: &str) -> GameEvent {
    GameEvent::CommandRun { name: name.into() }
}

mod session {
    use super::*;

    #[test]
    fn une_commande_change_le_dossier_courant_des_suivantes() {
        let machine = player_machine().file("/srv/notes/a.txt", "note");
        let mut terminal = Terminal::on(machine, web_server()).with_commands([CD, LAUNCH]);
        assert_eq!(terminal.run("cat a.txt").exit_code(), 1);
        terminal.run("cd /srv/notes");
        assert_eq!(terminal.prompt(), "recrue@kali:/srv/notes$ ");
        assert_eq!(terminal.print("cat a.txt"), "note");
        // Une commande lancée par une autre agit sur la même session.
        terminal.run("lance cd /home/recrue");
        assert_eq!(terminal.prompt(), "recrue@kali:~$ ");
        assert_eq!(terminal.print("cat mission.txt"), "Bienvenue");
    }
}

mod launching {
    use super::*;

    fn terminal() -> Terminal {
        Terminal::new().with_commands([LAUNCH])
    }

    #[test]
    fn la_sortie_et_le_code_reviennent_a_la_commande_qui_lance() {
        let mut terminal = terminal();
        let output = terminal.run("lance cat mission.txt absent");
        let shown = (output.stdout(), output.stderr(), output.exit_code());
        let error = "cat: absent: No such file or directory";
        assert_eq!(shown, ("[Bienvenue]", error, 1));
        let read = GameEvent::FileRead {
            host: "10.10.0.2".into(),
            path: "/home/recrue/mission.txt".into(),
        };
        assert_eq!(terminal.events(), [started("lance"), started("cat"), read]);
    }

    #[test]
    fn une_commande_lancee_peut_en_lancer_une_autre() {
        assert_eq!(
            terminal().print("lance lance cat mission.txt"),
            "[[Bienvenue]]"
        );
    }

    #[test]
    fn l_aide_d_une_commande_lancee_est_la_meme_qu_au_terminal() {
        let help = terminal().print("cat --help");
        assert_eq!(terminal().print("lance cat --help"), format!("[{help}]"));
    }

    /// `--` compte comme un argument : le texte de `-c` n'est réclamé que s'il est seul.
    #[test]
    fn un_script_lance_par_une_autre_commande_n_est_pas_simule() {
        let indirect = |example: &str| {
            format!(
                "(CyberLab) un script lancé par un autre programme (sudo, xargs, find -exec, env) n'est pas simulé : tape « {example} » directement."
            )
        };
        let no_text = "bash: -c: option requires an argument".to_owned();
        for (line, expected) in [
            ("lance bash -c", (no_text, 2)),
            ("lance bash -- -c", (indirect("bash -c …"), 126)),
            ("lance bash -c :", (indirect("bash -c …"), 126)),
            ("lance sh -- f", (indirect("sh fichier"), 126)),
        ] {
            assert_eq!(terminal().fail(line), expected, "{line}");
        }
    }

    #[test]
    fn une_commande_inconnue_est_signalee_a_celle_qui_la_lance() {
        let mut terminal = terminal();
        let refusal = ("nmpa : introuvable".to_owned(), 127);
        assert_eq!(terminal.fail("lance nmpa x"), refusal);
        assert_eq!(terminal.events(), [started("lance")]);
    }

    #[test]
    fn une_interruption_arrete_aussi_la_commande_qui_a_lance() {
        const INTERRUPTED: FakeCommand = FakeCommand {
            name: "interrompue",
            run: |_| Err(Interruption::Budget),
        };
        let mut terminal = Terminal::new().with_commands([LAUNCH, INTERRUPTED]);
        let budget = Countdown::new(u32::MAX);
        assert_eq!(
            terminal.run_within("lance interrompue", &budget),
            Err(Interruption::Budget)
        );
    }
}

mod limits {
    use super::*;

    /// Plus petit nombre de vérifications du budget qui laisse finir la ligne.
    fn checks_needed(line: &str) -> u32 {
        let finishes = |checks: &u32| {
            let budget = Countdown::new(*checks);
            Terminal::new().run_within(line, &budget).is_ok()
        };
        (0..100).find(finishes).unwrap()
    }

    #[test]
    fn le_budget_est_verifie_a_la_fin_d_une_ligne_et_dans_les_longues_boucles() {
        assert_eq!(checks_needed("submit x"), 1);
        // Une fois par fichier, et une de plus au début d'un texte à mettre en forme.
        assert_eq!(checks_needed("cat w.txt"), 2);
        assert_eq!(checks_needed("cat w.txt w.txt w.txt"), 4);
        assert_eq!(checks_needed("cat -n w.txt"), 3);
        // Une fois par cible, par machine rapportée et par découverte.
        assert_eq!(checks_needed("nmap x"), 2);
        assert_eq!(checks_needed("nmap x y z"), 4);
        assert_eq!(checks_needed("nmap -sn 10.10.0.10"), 4);
        assert_eq!(checks_needed("nmap 10.10.0.10"), 6);
    }

    #[test]
    fn un_long_texte_est_mis_en_forme_par_tranches() {
        let machine = player_machine().file(
            "/home/recrue/long",
            "
"
            .repeat(3 * 1024),
        );
        let mut terminal = Terminal::on(machine, web_server());
        let mut run = |checks| terminal.run_within("cat -n long", &Countdown::new(checks));
        assert_eq!(run(4), Err(Interruption::Budget));
        assert!(run(5).is_ok());
    }

    /// `repete fichier` : lit le fichier jusqu'à la première erreur, et affiche le nombre de lectures.
    fn repeat(context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        for count in 1.. {
            let result = context.run_command("cat", context.arguments())?.unwrap();
            if result.exit_code() != 0 {
                return Ok(CommandResult::new(count.to_string(), result.stderr(), 1));
            }
        }
        Ok(CommandResult::success(""))
    }

    #[test]
    fn le_travail_d_une_ligne_est_partage_et_se_renouvelle_a_la_suivante() {
        const REPEAT: FakeCommand = FakeCommand {
            name: "repete",
            run: repeat,
        };
        let machine = player_machine().file("/home/recrue/gros", "x".repeat(256 * 1024));
        let mut terminal = Terminal::on(machine, web_server()).with_commands([REPEAT]);
        // Lire et afficher 256 Kio coûte 2 049 unités, sur les 100 000 d'une ligne.
        let notice = "cat: (CyberLab) arrêt : trop de texte traité sur cette ligne (boucle ou tube trop gros).";
        for _ in 0..2 {
            let output = terminal.run("repete gros");
            assert_eq!((output.stdout(), output.stderr()), ("49", notice));
        }
        assert_eq!(terminal.run("cat gros").exit_code(), 0);
    }
}

/// Chaque groupe montré coûte un travail que la référence ne compte pas : le chercher, en plus d'écrire son nom.
#[test]
fn id_compte_le_travail_de_chaque_groupe_montre() {
    let work_left = |context: &mut CommandContext<'_>| {
        let left = context.uncounted_left();
        Ok(CommandResult::success(left.to_string()))
    };
    let left_after_id = |groups: usize| -> u64 {
        let lines = (0..groups).map(|k| format!("g{k:03}:x:{}:admin\n", 5000 + k));
        let machine = shared_machine().file("/etc/group", lines.collect::<String>());
        let left = FakeCommand {
            name: "reste",
            run: work_left,
        };
        let mut terminal = Terminal::on(machine, web_server()).with_commands([left]);
        terminal.run("id admin > /dev/null");
        let output = terminal.print("id admin > /dev/null; reste");
        output.parse().unwrap()
    };
    let written = ",5000(g000)".len() as u64;
    let work = left_after_id(100) - left_after_id(500);
    assert!(work >= 400 * (16 + written), "{work}");
}

/// Le moteur TypeScript relit `/etc/passwd` et `/etc/group` à chaque nom cherché : 4 composants de chemin, qui entament le
/// travail de la ligne.
#[test]
fn les_comptes_et_les_regles_relus_comptent_autant_que_dans_la_reference() {
    let rules = format!("{NO_PASSWORD}@include plus\n@include absent\n@includedir /etc/r.d\n");
    let more =
        "%absent,%recrue,%autre ALL=/usr/bin/w\n%absent ailleurs=ALL\n%absent,admin ALL=!x\n";
    let machine = shared_machine()
        .file("/etc/sudoers", rules)
        .file("/etc/plus", more)
        .file("/etc/r.d/a", "")
        .file("/etc/r.d/b~", "");
    let mut terminal = Terminal::on(machine, web_server());
    let rules_of_recrue = 2 + 2 * 2 + 2 + (2 + 2 * 3) + 4 * (2 + 1);
    let rules_of_root = 2 + 2 * 2 + 2 + (2 + 2 * 3) + 4 * (3 + 1);
    for (line, expected) in [
        ("true", 0),
        ("id -u", 0),
        ("id -G", 0),
        ("id -un", 4),
        ("id -gn", 4),
        ("id -Gn", 4 * 2),
        ("id", 4 * 4),
        ("id -u admin", 4 * 2),
        ("id admin", 4 * (2 + 3)),
        ("id personne", 4),
        ("ps", 0),
        ("ps -u ,", 0),
        ("ps -u root,admin -u recrue", 4),
        ("ps -u personne", 4),
        ("su personne", 4),
        ("/usr/bin/true", 2),
        // Un script : le programme n'est cherché qu'une fois, puis le fichier.
        ("/usr/bin/bash scripts", 1 + 3),
        ("sudo -u personne id", 4),
        ("sudo true", 4 * 2 + rules_of_recrue),
        ("sudo id -un", 4 * 2 + rules_of_recrue + 4),
        (
            "sudo sudo true",
            4 * 2 + rules_of_recrue + 4 * 2 + rules_of_root,
        ),
    ] {
        for _ in 0..2 {
            let start = terminal.files().steps();
            terminal.run(line);
            assert_eq!(terminal.files().steps() - start, expected, "{line}");
        }
    }
}
