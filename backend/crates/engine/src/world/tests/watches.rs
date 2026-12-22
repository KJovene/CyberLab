//! Fichiers surveillés ; la fin d'une ligne et celle d'un script se testent par le terminal.

use crate::events::GameEvent;
use crate::limits::Interruption;
use crate::testing::{Countdown, Terminal, player_machine, web_server};
use crate::world::FileWatch;

const RAPPORT: &str = "/home/recrue/rapport.txt";
const PREUVE: &str = "/home/recrue/preuve.txt";

/// `rapport.txt`, absent, dont le contenu et ce que les scripts y écrivent sont testés ; `preuve.txt`, à garder intacte.
fn terminal() -> Terminal {
    let machine = player_machine()
        .file(PREUVE, "intacte\n")
        .file("/home/recrue/copie", "intacte\n")
        .file("/home/recrue/ajoute.sh", "echo trouvé >> rapport.txt\n")
        .file("/home/recrue/rien.sh", "echo a >> rapport.txt\n")
        .file(
            "/home/recrue/imbrique.sh",
            "bash ajoute.sh\necho b >> rapport.txt\n",
        )
        .file(
            "/home/recrue/arrete.sh",
            "echo trouvé > rapport.txt\necho ${X?vide}\n",
        )
        .file(
            "/home/recrue/limite.sh",
            "echo trouvé > rapport.txt\nfor i in {1..1001}; do :; done\n",
        )
        .watch(
            FileWatch::new(RAPPORT, "rapport", |text| text.contains("trouvé"))
                .with_script_check("par-script"),
        )
        .watch(FileWatch::new(PREUVE, "intacte", |text| {
            text == "intacte\n"
        }))
        .watch(FileWatch::new(PREUVE, "abimee", |text| text != "intacte\n").or_absent());
    Terminal::on(machine, web_server())
}

/// Tests vérifiés par une ligne.
fn matched(terminal: &mut Terminal, line: &str) -> Vec<String> {
    let before = terminal.events().len();
    terminal.run(line);
    checks(&terminal.events()[before..])
}

fn checks(events: &[GameEvent]) -> Vec<String> {
    let checks = events.iter().filter_map(|event| match event {
        GameEvent::FileMatched { host, check, .. } => {
            assert_eq!(host, "10.10.0.2");
            Some(check.clone())
        }
        _ => None,
    });
    checks.collect()
}

#[test]
fn un_fichier_est_teste_a_la_fin_de_la_ligne_qui_le_change() {
    let mut terminal = terminal();
    assert!(
        matched(&mut terminal, "echo début").is_empty(),
        "le premier contenu ne compte pas"
    );
    assert!(matched(&mut terminal, "echo rien > rapport.txt").is_empty());
    assert_eq!(
        matched(&mut terminal, "echo trouvé >> rapport.txt; echo a"),
        ["rapport"]
    );
    let last = terminal.events().last();
    assert!(matches!(last, Some(GameEvent::FileMatched { path, .. }) if path == RAPPORT));
    assert!(
        matched(&mut terminal, "cat rapport.txt").is_empty(),
        "inchangé"
    );
    // Seul compte l'état final de la ligne.
    assert!(
        matched(
            &mut terminal,
            "echo trouvé > rapport.txt; echo a > rapport.txt"
        )
        .is_empty()
    );
}

/// Aucune commande portée ne retire encore un fichier : le disque est changé directement.
#[test]
fn la_disparition_d_un_fichier_peut_etre_surveillee() {
    let mut terminal = terminal();
    let root = crate::vfs::Credentials::root();
    let author = crate::vfs::Author::new(&root, crate::testing::START_MS + 5_000);
    for path in [PREUVE, "/home/recrue/mission.txt"] {
        terminal.files_mut().remove(path, &author).unwrap();
    }
    assert_eq!(
        matched(&mut terminal, "echo a"),
        ["abimee"],
        "une seule fois"
    );
    assert!(matched(&mut terminal, "echo a").is_empty());
    // Revenu intact, puis changé ; un fichier jamais vu ne disparaît pas.
    assert_eq!(
        matched(&mut terminal, "cat copie > preuve.txt"),
        ["intacte"]
    );
    assert_eq!(matched(&mut terminal, "echo b > preuve.txt"), ["abimee"]);
}

#[test]
fn une_date_nouvelle_suffit_a_retester_un_contenu_identique() {
    let mut terminal = terminal();
    let line = "echo trouvé > rapport.txt";
    assert_eq!(matched(&mut terminal, line), ["rapport"]);
    // Même date et même contenu : réécrit par la même action.
    assert!(matched(&mut terminal, line).is_empty());
    terminal.advance_clock();
    assert_eq!(matched(&mut terminal, line), ["rapport"]);
}

#[test]
fn ce_qu_un_script_ecrit_est_teste_a_sa_fin() {
    let mut terminal = terminal();
    assert_eq!(
        matched(&mut terminal, "bash ajoute.sh"),
        ["par-script", "rapport"]
    );
    // Le test précède la fin du script.
    let events = terminal.events();
    let position = |is: fn(&GameEvent) -> bool| events.iter().position(is);
    let test = position(|event| matches!(event, GameEvent::FileMatched { .. }));
    assert!(test < position(|event| matches!(event, GameEvent::ScriptEnded { .. })));
    terminal.advance_clock();
    // « trouvé » est déjà là, mais ce n'est pas ce script qui l'a écrit.
    assert_eq!(matched(&mut terminal, "bash rien.sh"), ["rapport"]);
    terminal.advance_clock();
    assert_eq!(
        matched(&mut terminal, "echo trouvé > rapport.txt"),
        ["rapport"]
    );
    // Seul le script lancé à l'invite est testé, une fois, avec ce qu'ont écrit ceux qu'il lance.
    terminal.advance_clock();
    assert_eq!(
        matched(&mut terminal, "source imbrique.sh"),
        ["par-script", "rapport"]
    );
    // Un script arrêté par une erreur est fini ; par une limite, non.
    terminal.advance_clock();
    assert_eq!(
        matched(&mut terminal, "bash arrete.sh"),
        ["par-script", "rapport"]
    );
    terminal.advance_clock();
    assert_eq!(matched(&mut terminal, "bash limite.sh"), ["rapport"]);
    // `bash -c` et `bash < f` ne sont pas des fichiers de script.
    terminal.advance_clock();
    assert_eq!(matched(&mut terminal, "bash < ajoute.sh"), ["rapport"]);
}

/// Le contenu testé peut être long : un rejeu peut s'arrêter avant.
#[test]
fn le_budget_est_verifie_avant_un_test() {
    let count = |line: &str| {
        let finishes = |checks: &u32| {
            let budget = Countdown::new(*checks);
            terminal().run_within(line, &budget).is_ok()
        };
        (0..100).find(finishes).unwrap()
    };
    assert_eq!(count("echo a > autre") + 1, count("echo a > rapport.txt"));
    let stopped = terminal().run_within("echo a > rapport.txt", &Countdown::new(1));
    assert_eq!(stopped, Err(Interruption::Budget));
}
