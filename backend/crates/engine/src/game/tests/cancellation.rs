//! Lignes annulées quand leur temps est écoulé.

use super::*;
use crate::clock::SimClock;
use crate::commands::CommandContext;
use crate::mission::{FlagPath, Mission, Objective};
use crate::testing::{player_machine, web_server};
use crate::world::{FileWatch, NewProcess, Pid, Respawn, World, WorldError};

const NOTICE: &str = "bash: (CyberLab) ligne annulée";

/// La mission d'essai, sur une machine où cron relance un processus tué et où la mission surveille deux fichiers.
struct WatchedMission;

impl Mission for WatchedMission {
    fn id(&self) -> &'static str {
        TEST_MISSION.id()
    }

    fn flag(&self) -> &str {
        TEST_MISSION.flag()
    }

    fn base_xp(&self) -> u32 {
        TEST_MISSION.base_xp()
    }

    fn objectives(&self) -> &[Objective] {
        TEST_MISSION.objectives()
    }

    fn paths(&self) -> &[FlagPath] {
        TEST_MISSION.paths()
    }

    fn create_world(&self, clock: SimClock) -> Result<World, WorldError> {
        let task = NewProcess::new("recrue", "/bin/sh /usr/local/bin/sync.sh", START_MS);
        let task = task.with_respawn(Respawn::WhileCronRuns("sync.sh".into()));
        // Deux fichiers : une ligne qui écrit dans les deux peut être annulée entre leurs vérifications.
        let machine = player_machine()
            .process(Pid::new(4300), task)
            .crontabs([("recrue", "* * * * * /usr/local/bin/sync.sh\n")])
            .watch(FileWatch::new("/tmp/f", "premier", |text| {
                text.contains('b')
            }))
            .watch(FileWatch::new("/tmp/g", "second", |text| {
                text.contains('b')
            }));
        World::new(clock, machine, vec![web_server()])
    }
}

/// Lignes de toutes sortes. Avant elles : des fichiers, des variables, puis un shell de root ouvert.
const LINES: &[&str] = &[
    // Ce qui n'est cherché ou lu qu'une fois : les blancs d'une valeur, les règles et leurs réponses.
    ": $LONG; id; sudo -u recrue whoami; sudo -l",
    // Fichiers et dossiers : créés, allongés, réécrits, vidés.
    "echo a > n; echo b >> /tmp/f; cat w.txt mission.txt > /tmp/g; : > /tmp/vide; echo $(< /tmp/f) *.txt /tmp/*",
    // Shell : variables, dossier, masque, code de retour.
    "X=1; X+=$W; export Y=$X{1..3} Z; unset W V; cd /tmp; umask 77; : $LONG; printf '%d %s\\n' {1..4}; false",
    // Boucles, tubes, substitutions, scripts et motifs.
    "for i in {1..3}; do echo $(echo $i | cat | cat) ${W%%a*b}; done | cat; bash -c 'echo $0 > /tmp/h; ./absent' x; [ -f w.txt ]",
    // Comptes et règles : relus, puis gardés.
    "echo 'lea:x:1002:1002::/home/lea:/bin/bash' >> /etc/passwd; id lea; echo '# fin' >> /etc/sudoers; sudo id; sudo -l; sudo -k",
    // Processus et événements.
    "kill -9 $$; ps aux; nmap 10.10.0.10; curl -s http://10.10.0.10/ -o /dev/null; submit faux",
    // Une tâche tuée, puis relancée par cron au début de la ligne suivante.
    "kill -9 4300; echo a | cat",
    "ps aux | cat",
    // Shells et programmes ouverts, puis fermés.
    "su recrue",
    "sudo -u recrue sudo -s",
    "recrue",
    "exit 3",
    // Rappel de l'historique.
    "!echo",
];

/// Comme les lignes d'une partie, avec `reste` : le travail que la ligne peut encore faire.
fn open(actions: Vec<SavedAction>) -> MissionRun {
    let mut registry = CommandRegistry::with_defaults();
    registry.register(Box::new(FakeCommand {
        name: "reste",
        run: |context: &mut CommandContext<'_>| {
            let left = context.uncounted_left().to_string();
            Ok(CommandResult::success(left))
        },
    }));
    let transcript = Transcript::recording();
    let mut run = MissionRun::open(&WatchedMission, START_MS, transcript, registry).unwrap();
    run.replay(actions, &Unlimited).unwrap();
    run
}

fn started() -> MissionRun {
    let mut run = open(Vec::new());
    for line in [
        "echo a > /tmp/f; echo b > /tmp/g; W=$(printf 'a b%.0s' {1..50}); V=1; LONG=$(printf 'aaaaa%.0s' {1..1000})",
        "sudo -s",
        "recrue",
        "W=$(printf 'a b%.0s' {1..50}); V=1; LONG=$(printf 'aaaaa%.0s' {1..1000}); id; sudo id",
    ] {
        let output = run.execute(line).unwrap();
        assert!(!output.stderr().contains("CyberLab"), "{}", output.stderr());
    }
    run
}

/// Tout ce qui se voit d'une partie, et ce qui n'en sort jamais : numéros des fichiers, places libres, compteurs, état vu
/// des fichiers surveillés, processus qui attendent de revenir.
fn picture(run: &MissionRun) -> String {
    let hosts = run.world().hosts().map(|(_, host)| {
        let (files, processes, logins) = (host.files(), host.processes(), host.logins());
        let watched = host.watched_state();
        format!("{files:?} {processes:?} {logins:?} {watched}")
    });
    let hosts: Vec<String> = hosts.collect();
    let now_ms = run.world().clock().now_ms();
    let shown = json!([run.actions(), run.transcript(), run.events(), run.history()]);
    let state = json!([run.state(), run.prompt(), run.is_input_masked()]);
    format!("{now_ms} {shown} {state} {} {hosts:?}", run.hidden_state())
}

/// Ce que chaque ligne donnerait, et le travail qu'elle demanderait : une mémoire que la ligne annulée aurait remplie
/// l'épargnerait aux suivantes.
fn what_follows(run: &mut MissionRun) -> String {
    let lines = [
        "recrue",
        "reste",
        ": $LONG; reste",
        "id; reste",
        "sudo -u recrue whoami; reste",
        "sudo id; reste",
        "sudo -l; reste",
        "echo c >> /tmp/f; cat /tmp/*; reste",
        "ps aux; echo $? $$ $X; ls; pwd; umask",
    ];
    let outputs = lines.map(|line| json!(run.execute(line).unwrap()).to_string());
    outputs.concat()
}

/// Annule `line` à chaque vérification du budget, de la première à la dernière ; renvoie leur nombre.
fn cancel_everywhere(run: &mut MissionRun, line: &str) -> u32 {
    let before = picture(run);
    let is_masked = run.is_input_masked();
    // Le nombre de vérifications se connaît en laissant finir la ligne, dans une copie de la partie.
    let mut copy = open(run.actions().to_vec());
    let checks = (0..).find(|&checks| {
        let budget = Countdown::new(checks);
        let output = copy.execute_or_cancel(line, &budget, NOTICE).unwrap();
        output.stderr() != NOTICE
    });
    let checks = checks.unwrap();
    for left in 0..checks {
        let budget = Countdown::new(left);
        let output = run.execute_or_cancel(line, &budget, NOTICE).unwrap();
        let expected = (NOTICE, "", 1, is_masked);
        let shown = (output.stderr(), output.stdout(), output.exit_code());
        assert_eq!((shown.0, shown.1, shown.2, output.is_masked()), expected);
        assert_eq!(picture(run), before, "{line} : {left}");
    }
    checks
}

#[test]
fn une_ligne_annulee_ne_change_rien_ou_qu_elle_s_arrete() {
    let mut run = started();
    for line in LINES {
        let checks = cancel_everywhere(&mut run, line);
        assert!(checks > 0, "{line}");
        run.execute(line).unwrap();
    }
}

/// La partie gardée se rejoue sans copie d'avant chaque ligne : elle doit s'arrêter aux mêmes limites.
#[test]
fn pouvoir_annuler_une_ligne_ne_lui_ajoute_aucun_travail() {
    for line in ["X=1; reste", "export V W; X+=$LONG; : $X; cd /tmp; reste"] {
        let [mut run, mut other] = [started(), started()];
        let output = run.execute_or_cancel(line, &Unlimited, NOTICE).unwrap();
        assert_eq!(json!(output), json!(other.execute(line).unwrap()), "{line}");
    }
}

#[test]
fn une_partie_gardee_se_rejoue_a_l_identique_apres_une_ligne_annulee() {
    let mut run = started();
    for line in LINES {
        cancel_everywhere(&mut run, line);
        let kept = run.actions().to_vec();
        assert_eq!(picture(&open(kept.clone())), picture(&run), "{line}");
        let mut untouched = open(kept.clone());
        assert_eq!(
            what_follows(&mut run),
            what_follows(&mut untouched),
            "{line}"
        );
        run = open(kept);
        run.execute(line).unwrap();
    }
}

/// Entre deux commandes, la ligne la plus longue peut n'avoir qu'un seul mot.
#[test]
fn un_long_mot_verifie_le_budget_avant_sa_fin() {
    let mut run = started();
    run.execute("B=$(printf '%900000s' '')").unwrap();
    let checks = |run: &mut MissionRun, name: &str| {
        cancel_everywhere(run, &format!(": {}", format!("${{{name}%x*}}").repeat(40)))
    };
    assert_eq!(checks(&mut run, "B"), checks(&mut run, "V") + 2);
}
