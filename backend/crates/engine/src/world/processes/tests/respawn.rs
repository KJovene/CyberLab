use super::*;

fn respawned(pid: u32) -> GameEvent {
    GameEvent::ProcessRespawned {
        host: "10.10.0.10".to_owned(),
        pid,
        command: SYNC_COMMAND.to_owned(),
        user: "admin".to_owned(),
    }
}

#[test]
fn un_processus_revient_au_pas_suivant_tant_que_la_crontab_le_lance() {
    let mut machine = Machine::web_server();
    machine.kill(SYNC, "TERM");
    // Pas avant que l'horloge avance.
    assert_eq!(machine.world.respawn_due(&mut |_| {}), []);
    assert_eq!(machine.tick(), [respawned(4301)]);
    let sync = machine.get(4301);
    assert_eq!((sync.parent(), sync.user()), (Pid::new(512), "admin"));
    assert_eq!(sync.started_at_ms(), START_MS + 1_000);
    assert_eq!(machine.tick(), []);

    machine.write(ADMIN_CRONTAB, "");
    assert!(
        machine.has(4301),
        "il tourne toujours, il faut le tuer de nouveau"
    );
    machine.kill(4301, "KILL");
    assert_eq!((machine.tick(), machine.tick()), (vec![], vec![]));
    // La tâche revient : lui aussi.
    machine.write("/etc/cron.d/x", "@hourly admin /usr/local/bin/sync.sh\n");
    assert_eq!(machine.tick(), [respawned(4302)]);
}

#[test]
fn la_crontab_est_lue_au_pas_suivant_quels_que_soient_ses_droits() {
    let mut machine = Machine::web_server();
    machine.kill(SYNC, "TERM");
    let world = Author::world(START_MS);
    let files = machine.world.host_mut(machine.id).files_mut();
    files.set_mode(ADMIN_CRONTAB, 0, &world).unwrap();
    let nobody = Some(65_534);
    files
        .set_owner(ADMIN_CRONTAB, nobody, nobody, FinalLink::Follow, &world)
        .unwrap();
    assert_eq!(machine.tick(), [respawned(4301)]);
    machine.kill(4301, "TERM");
    machine.write(ADMIN_CRONTAB, "# rien\n");
    assert_eq!(machine.tick(), []);
}

#[test]
fn rien_ne_revient_pendant_que_cron_est_arrete() {
    let mut machine = Machine::web_server();
    machine.kill(512, "TERM");
    machine.kill(SYNC, "TERM");
    assert_eq!(machine.tick(), []);
    assert_eq!(
        machine.table().unit_state("cron"),
        Some(ServiceState::Inactive)
    );
    let now_ms = machine.world.clock().now_ms();
    machine.table_mut().start_unit("cron", now_ms);
    // L'ancien parent n'existe plus : init l'adopte.
    assert_eq!(machine.tick(), [respawned(4302)]);
    assert_eq!(machine.get(4302).parent(), Pid::INIT);
}

#[test]
fn un_processus_arrete_puis_tue_revient_en_marche() {
    let mut machine = Machine::web_server();
    machine.signal(SYNC, "STOP");
    machine.signal(SYNC, "TERM");
    machine.kill(SYNC, "KILL");
    machine.tick();
    assert!(!machine.get(4301).is_stopped());
    assert_eq!(machine.signal(4301, "CONT"), SignalEffect::Continued);
}

#[test]
fn un_ouvrier_est_remplace_par_son_maitre_sans_evenement() {
    let mut machine = Machine::web_server();
    machine.kill(609, "KILL");
    assert_eq!(machine.running("nginx: worker"), Vec::<u32>::new());
    assert_eq!(machine.tick(), []);
    assert_eq!(machine.running("nginx: worker"), [4301]);
    let worker = machine.get(4301);
    assert_eq!(
        (worker.parent(), worker.user()),
        (Pid::new(608), "www-data")
    );

    // Le maître meurt aussi : plus personne ne le remplace.
    machine.kill(4301, "KILL");
    machine.kill(608, "TERM");
    assert_eq!(machine.tick(), []);
    assert_eq!(machine.running("nginx"), Vec::<u32>::new());
}

#[test]
fn les_crontabs_sont_lues_et_comptees_une_fois_par_pas() {
    let twin = NewProcess::new("admin", "sync.sh bis", START_MS)
        .with_respawn(Respawn::WhileCronRuns("sync.sh bis".to_owned()));
    let host = web_server()
        .process(Pid::new(4299), twin)
        .file("/etc/crontab", "# été\n");
    let mut machine = Machine::new(host.file("/etc/cron.d/a", "#\n"));
    let read = |machine: &mut Machine| {
        let mut sizes = Vec::new();
        machine
            .world
            .respawn_due(&mut |characters| sizes.push(characters));
        sizes
    };
    machine.write(ADMIN_CRONTAB, "#");
    assert!(read(&mut machine).is_empty(), "rien à relancer");
    machine.kill(4299, "TERM");
    machine.kill(SYNC, "TERM");
    assert!(read(&mut machine).is_empty(), "trop tôt");
    machine.world.clock_mut().rewind(1);
    assert_eq!(read(&mut machine), [1, 6, 2]);
    assert!(read(&mut machine).is_empty(), "déjà fait à ce pas");
    machine.world.clock_mut().rewind(2);
    assert_eq!(read(&mut machine), [1, 6, 2]);
}

#[test]
fn une_relance_attend_une_place_dans_la_table() {
    let mut machine = Machine::web_server();
    machine.kill(SYNC, "TERM");
    let filler = || NewProcess::new("root", "x", START_MS);
    let mut last = Pid::INIT;
    while let Some(pid) = machine.table_mut().spawn(filler()) {
        last = pid;
    }
    assert_eq!(machine.tick(), []);
    machine.table_mut().end(&[last]);
    assert_eq!(machine.tick(), [respawned(last.get() + 1)]);
}

#[test]
fn un_ouvrier_dont_le_maitre_n_est_pas_dans_la_table_est_oublie() {
    let apache = |command| NewProcess::new("www-data", command, START_MS).of_service("apache2");
    let filler = |pid| NewProcess::new("root", format!("rempli {pid}"), START_MS);
    let host = HostBuilder::new("10.10.0.10", "web01", "Linux")
        .service(service(80, "http", "Apache httpd 2.4.58"))
        .process(Pid::new(7001), apache("ouvrier").child_of(Pid::new(7000)));
    let host = (5_000..5_985).fold(host, |host, pid| host.process(Pid::new(pid), filler(pid)));
    // Coupé par la borne de la table, mais toujours le principal de l'unité.
    let mut machine = Machine::new(host.process(Pid::new(7000), apache("maître")));
    assert!(!machine.has(7000));
    assert_eq!(
        machine.table().unit_state("apache2"),
        Some(ServiceState::Active)
    );
    machine.kill(7001, "KILL");
    assert_eq!(machine.tick(), []);
    assert_eq!(machine.running("ouvrier"), Vec::<u32>::new());
}
