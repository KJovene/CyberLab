use super::*;
use crate::world::processes::table::MAX_PROCESSES;

fn sleeper() -> NewProcess {
    NewProcess::new("admin", "sleep 60", START_MS)
}

#[test]
fn un_numero_n_est_jamais_reutilise() {
    let mut machine = Machine::web_server();
    let table = machine.table_mut();
    let first = table.spawn(sleeper()).unwrap();
    assert_eq!(first, Pid::new(4301));
    table.end(&[first]);
    assert_eq!(table.reserve(3), Some(Pid::new(4302)));
    assert_eq!(table.spawn(sleeper()), Some(Pid::new(4305)));
}

#[test]
fn init_adopte_les_enfants_d_un_processus_qui_finit() {
    let mut machine = Machine::web_server();
    let table = machine.table_mut();
    let parent = table.spawn(sleeper()).unwrap();
    let child = table.spawn(sleeper().child_of(parent)).unwrap();
    let grandchild = table.spawn(sleeper().child_of(child)).unwrap();
    table.end(&[parent, Pid::new(99_999)]);
    assert_eq!(table.get(child).unwrap().parent(), Pid::INIT);
    assert_eq!(table.get(grandchild).unwrap().parent(), child);
}

#[test]
fn la_table_est_bornee_et_se_remplit_du_systeme_d_abord() {
    let worker = || NewProcess::new("root", "/usr/bin/worker", START_MS);
    let host = (5_000..6_200).fold(web_server(), |host, pid| {
        host.process(Pid::new(pid), worker())
    });
    let mut machine = Machine::new(host);
    assert_eq!(machine.table().list().len(), MAX_PROCESSES);
    assert!(machine.has(609));
    let last = *machine.pids().last().unwrap();
    assert_eq!(machine.table_mut().spawn(sleeper()), None);
    // Un refus ne prend pas de numéro.
    machine.table_mut().end(&[Pid::new(4242)]);
    assert_eq!(
        machine.table_mut().spawn(sleeper()),
        Some(Pid::new(last + 1))
    );
}

#[test]
fn le_premier_terminal_libre_est_donne() {
    let mut machine = Machine::web_server();
    let table = machine.table_mut();
    assert_eq!(table.free_terminal(), "pts/0");
    let first = table.spawn(sleeper().on_terminal("pts/0")).unwrap();
    table.spawn(sleeper().on_terminal("pts/1"));
    assert_eq!(table.free_terminal(), "pts/2");
    table.end(&[first]);
    assert_eq!(table.free_terminal(), "pts/0");
}

#[test]
fn le_nom_court_est_celui_de_comm() {
    let name = |command: &str| {
        NewProcess::new("root", command, 0)
            .with_pid(Pid::new(9))
            .short_name()
    };
    for (command, expected) in [
        ("/usr/sbin/cron -f", "cron"),
        ("-bash", "bash"),
        ("sshd: admin@pts/0", "sshd"),
        ("/lib/systemd/systemd-journald", "systemd-journal"),
        ("[pas-un-thread]", "[pas-un-thread]"),
        ("calcul\tlong", "calcul\tlong"),
        ("été-de-la-première-heure", "été-de-la-premi"),
        ("", ""),
    ] {
        assert_eq!(name(command), expected);
    }
    let thread = NewProcess::new("root", "[kworker/0:0H-events]", 0).as_kernel_thread();
    assert_eq!(thread.with_pid(Pid::new(8)).short_name(), "kworker/0:0H-ev");
}

#[test]
fn l_etat_et_les_memoires_se_deduisent() {
    let process = |cpu: u32, memory: u32| {
        let process = NewProcess::new("root", "x", START_MS).with_cpu(Percent::tenths(cpu));
        process
            .with_memory(Percent::tenths(memory))
            .with_pid(Pid::new(9))
    };
    assert_eq!(process(499, 0).state(), "S");
    assert_eq!(process(500, 0).state(), "R");
    // Relevé sur le moteur TypeScript.
    for (memory, resident, virtual_size) in
        [(0, 0, 4_096), (2, 4_028, 11_346), (31, 62_432, 116_474)]
    {
        let process = process(0, memory);
        assert_eq!(
            (process.resident_kb(), process.virtual_kb()),
            (resident, virtual_size)
        );
    }
}

#[test]
fn le_temps_de_processeur_a_les_arrondis_du_moteur_typescript() {
    let seconds = |tenths, age_ms| {
        let process = NewProcess::new("root", "x", 0).with_cpu(Percent::tenths(tenths));
        process.with_pid(Pid::new(9)).cpu_seconds(age_ms)
    };
    assert_eq!(seconds(973, 700_000), 681);
    assert_eq!(seconds(1_500, 40_000_000_000), 60_000_000);
    assert_eq!(seconds(973, -5_000), 0);
    // 2,3 % de 3 000 secondes en font 69, mais 2,3 n'a pas de valeur exacte en binaire.
    assert_eq!(seconds(23, 3_000_000), 68);
}

#[test]
fn un_pourcentage_s_affiche_au_dixieme() {
    assert_eq!(Percent::tenths(973).to_string(), "97.3");
    assert_eq!(Percent::tenths(1_500).whole(), 150);
    assert_eq!(Percent::tenths(973).in_tenths(), 973);
    // 0,199 % : tronqué, pas arrondi.
    assert_eq!(Percent::of_memory(4_007).to_string(), "0.1");
    assert_eq!(Percent::of_memory(365_448).to_string(), "18.1");
}

#[test]
fn les_connexions_sont_notees_dans_l_ordre() {
    let mut log = LoginLog::default();
    let first = log.open(LoginRecord::new("admin", "pts/0", "10.10.0.2", START_MS));
    log.open(LoginRecord::new(
        "deploy",
        "pts/1",
        "10.10.0.3",
        START_MS + 1_000,
    ));
    log.close(first, START_MS + 5_000);
    let closed: Vec<Option<i64>> = log
        .records()
        .iter()
        .map(LoginRecord::closed_at_ms)
        .collect();
    assert_eq!(closed, [Some(START_MS + 5_000), None]);
    let login = &log.records()[1];
    let origin = (
        login.user(),
        login.terminal(),
        login.origin(),
        login.opened_at_ms(),
    );
    assert_eq!(origin, ("deploy", "pts/1", "10.10.0.3", START_MS + 1_000));
}

#[test]
fn les_numeros_epuises_ne_donnent_plus_de_processus() {
    let last = NewProcess::new("root", "dernier", START_MS);
    let mut machine = Machine::new(web_server().process(Pid::new(u32::MAX - 1), last));
    let table = machine.table_mut();
    assert_eq!(table.spawn(sleeper()), Some(Pid::new(u32::MAX)));
    assert_eq!(table.spawn(sleeper()), None);
    assert_eq!(table.reserve(1), None);
    assert_eq!(table.reserve(0), None);
}

#[test]
fn un_numero_declare_au_bout_de_l_intervalle_ne_bloque_pas_la_preparation() {
    let declared = |name| NewProcess::new("root", name, START_MS);
    let host = HostBuilder::new("10.10.0.20", "srv", "Linux")
        .process(Pid::new(u32::MAX), declared("dernier"))
        .process(Pid::new(1), declared("premier"));
    let mut machine = Machine::new(host);
    assert_eq!(machine.get(2).command(), "/sbin/init");
    assert_eq!(machine.table_mut().spawn(sleeper()), None);
}

#[test]
fn la_table_connait_le_demarrage_de_sa_machine() {
    let machine = Machine::web_server();
    let kali = machine.world.host(machine.world.attacker()).processes();
    assert_eq!(kali.booted_at_ms(), START_MS - 863_000);
    assert_eq!(
        machine.table().booted_at_ms(),
        machine.get(1).started_at_ms()
    );
}
