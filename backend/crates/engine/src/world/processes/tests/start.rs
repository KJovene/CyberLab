use super::*;

/// Une ligne par processus : numéro, parent, utilisateur, `%CPU`, `%MEM`, mémoires, terminal, état, secondes depuis le
/// démarrage de la machine, nom.
fn lines(machine: &Machine) -> Vec<String> {
    let table = machine.table().list();
    let booted_at_ms = table[0].started_at_ms();
    let lines = table.iter().map(|process| {
        format!(
            "{} {} {} {} {} {} {} {} {} {} {}",
            process.pid(),
            process.parent(),
            process.user(),
            process.cpu(),
            process.memory(),
            process.virtual_kb(),
            process.resident_kb(),
            process.terminal().unwrap_or("?"),
            process.state(),
            (process.started_at_ms() - booted_at_ms) / 1_000,
            process.short_name(),
        )
    });
    lines.collect()
}

/// Relevé sur le moteur TypeScript.
#[test]
fn la_table_d_un_serveur_est_celle_du_moteur_typescript() {
    let machine = Machine::new(
        HostBuilder::new("10.10.0.10", "web01", "Ubuntu 22.04")
            .service(service(22, "ssh", "OpenSSH 8.9p1"))
            .service(service(80, "http", "nginx 1.18.0")),
    );
    assert_eq!(machine.get(1).started_at_ms(), START_MS - 713_548_000);
    let expected = [
        "1 0 root 0.0 0.6 168120 12960 ? Ss 0 init",
        "2 0 root 0.0 0.0 0 0 ? S 0 kthreadd",
        "3 2 root 0.0 0.0 0 0 ? I< 0 rcu_gp",
        "4 2 root 0.0 0.0 0 0 ? I< 0 rcu_par_gp",
        "5 2 root 0.0 0.0 0 0 ? I< 0 slub_flushwq",
        "6 2 root 0.0 0.0 0 0 ? I< 0 netns",
        "8 2 root 0.0 0.0 0 0 ? I< 0 kworker/0:0H-ev",
        "10 2 root 0.0 0.0 0 0 ? I< 0 mm_percpu_wq",
        "11 2 root 0.0 0.0 0 0 ? I 0 rcu_tasks_kthre",
        "13 2 root 0.0 0.0 0 0 ? S 0 ksoftirqd/0",
        "14 2 root 0.0 0.0 0 0 ? I 0 rcu_preempt",
        "15 2 root 0.0 0.0 0 0 ? S 0 migration/0",
        "17 2 root 0.0 0.0 0 0 ? S 0 cpuhp/0",
        "22 2 root 0.0 0.0 0 0 ? S 0 kdevtmpfs",
        "28 2 root 0.0 0.0 0 0 ? S 0 kswapd0",
        "233 1 root 0.0 0.7 41484 14848 ? Ss 2 systemd-journal",
        "262 1 root 0.0 0.3 25476 6464 ? Ss 3 systemd-udevd",
        "512 1 root 0.0 0.1 6608 2732 ? Ss 4 cron",
        "517 1 root 0.0 0.3 25324 7988 ? Ss 5 systemd-logind",
        "540 1 root 0.0 0.0 5868 1052 tty1 Ss+ 6 agetty",
        "600 1 root 0.0 0.4 15432 9216 ? Ss 7 sshd",
        "608 1 root 0.0 0.0 10348 1584 ? Ss 8 nginx",
        "609 608 www-data 0.0 0.1 10984 3528 ? S 8 nginx",
    ];
    assert_eq!(lines(&machine), expected);
}

#[test]
fn la_machine_du_joueur_a_demarre_un_quart_d_heure_avant() {
    let machine = Machine::web_server();
    let kali = machine.world.host(machine.world.attacker()).processes();
    assert_eq!(kali.list()[0].started_at_ms(), START_MS - 863_000);
    // Aucun service : les démons, et rien au-delà.
    assert_eq!(kali.list().last().map(Process::pid), Some(Pid::new(540)));
}

#[test]
fn les_processus_declares_gardent_leur_numero_et_le_suivant_en_part() {
    let mut machine = Machine::web_server();
    let pids = machine.pids();
    assert_eq!(pids[pids.len() - 5..], [608, 609, 4100, 4242, SYNC]);
    assert_eq!(machine.table_mut().reserve(1), Some(Pid::new(4301)));

    // Un numéro déclaré n'est plus disponible pour le système : le suivant est pris.
    let taken = |pid| NewProcess::new("root", format!("p{pid}"), START_MS);
    let host = HostBuilder::new("10.10.0.10", "web01", "Linux").service(service(22, "ssh", "8.9"));
    let host = [2, 3, 512, 599, 600]
        .into_iter()
        .fold(host, |host, pid| host.process(Pid::new(pid), taken(pid)));
    let machine = Machine::new(host);
    assert_eq!(machine.get(4).command(), "[kthreadd]");
    assert_eq!(machine.get(5).parent(), Pid::new(4));
    assert_eq!(machine.get(513).short_name(), "cron");
    // 601 est pris par `sshd -t`, qui a fini.
    assert_eq!(machine.get(602).short_name(), "sshd");
    assert!(!machine.has(601));
}

#[test]
fn chaque_logiciel_a_ses_processus() {
    let machine = Machine::new(
        HostBuilder::new("10.10.0.20", "srv", "Debian")
            .service(service(80, "http", "Apache httpd 2.4.58"))
            .service(service(21, "ftp", "vsftpd 3.0.3"))
            .service(service(3306, "mysql", "MySQL 8.0.36"))
            .service(service(3307, "mysql", "5.5.5-10.11.6-MariaDB"))
            .service(service(8080, "http", "Apache httpd 2.4.58"))
            .service(service(9000, "rendu", "rendu 2.1")),
    );
    let services: Vec<(u32, u32, &str)> = machine.table().list()[20..]
        .iter()
        .map(|process| {
            (
                process.pid().get(),
                process.parent().get(),
                process.command(),
            )
        })
        .collect();
    let expected = [
        (600, 1, "/usr/sbin/apache2 -k start"),
        (601, 600, "/usr/sbin/apache2 -k start"),
        (602, 600, "/usr/sbin/apache2 -k start"),
        (610, 1, "/usr/sbin/vsftpd /etc/vsftpd.conf"),
        (618, 1, "/usr/sbin/mysqld"),
        (626, 1, "/usr/sbin/mariadbd"),
        (634, 1, "/usr/local/bin/rendu"),
    ];
    assert_eq!(services, expected);
    assert_eq!(machine.ports(), [80, 21, 3306, 3307, 8080, 9000]);
}

#[test]
fn une_unite_declaree_remplace_les_processus_du_jeu() {
    let render = |command| NewProcess::new("appli", command, START_MS).of_service("rendu");
    let machine = Machine::new(
        HostBuilder::new("10.10.0.10", "web01", "Linux")
            .service(service(9000, "rendu", "rendu 2.1"))
            .process(Pid::new(813), render("aide").child_of(Pid::new(812)))
            .process(Pid::new(812), render("maitre")),
    );
    assert_eq!(machine.pids()[20..], [812, 813]);
    // Le principal est celui dont le parent n'est pas de l'unité, même déclaré après son enfant.
    assert_eq!(machine.table().main_pid("rendu"), Some(Pid::new(812)));
}

#[test]
fn les_crontabs_sont_a_leur_utilisateur() {
    let machine = Machine::web_server();
    let info = |path| {
        let info = machine
            .host()
            .files()
            .stat(path, &Credentials::root())
            .unwrap();
        let rights = info.permissions();
        (rights.owner(), rights.group(), rights.mode())
    };
    assert_eq!(info("/var/spool/cron/crontabs"), (0, 101, 0o1730));
    assert_eq!(info(ADMIN_CRONTAB), (1000, 101, 0o600));

    let has_directory = |host| {
        let files = Machine::new(host);
        files
            .host()
            .files()
            .stat(CRONTABS_DIRECTORY, &Credentials::root())
            .is_ok()
    };
    let machine = || HostBuilder::new("10.10.0.20", "srv", "Debian");
    assert!(!has_directory(machine()));
    let no_crontab: [(&str, &str); 0] = [];
    assert!(has_directory(machine().crontabs(no_crontab)));
}

#[test]
fn une_crontab_deja_ecrite_par_la_mission_est_gardee() {
    let machine = Machine::new(web_server().file(ADMIN_CRONTAB, "# à moi\n"));
    assert_eq!(machine.host().read_text(ADMIN_CRONTAB), Some("# à moi\n"));
}
