use super::*;
use crate::vfs::{Author, FILE_MODE, Permissions, Vfs, WriteMode};

fn host_with(accounts: impl IntoIterator<Item = Account>, files: &[(&str, &str)]) -> World {
    let mut machine = HostBuilder::new("10.10.0.10", "web01", "Linux");
    for (path, content) in files {
        machine = machine.file(*path, *content);
    }
    for account in accounts {
        machine = machine.account(account);
    }
    World::new(SimClock::new(START_MS), player_machine(), vec![machine]).unwrap()
}

fn web01(world: &World) -> &Host {
    world.host(world.resolve_host("web01", None).unwrap())
}

/// Dernières lignes d'un fichier, après celles des comptes du système.
fn added_lines(host: &Host, path: &str, system: usize) -> Vec<String> {
    let text = host.read_text(path).unwrap();
    text.lines().skip(system).map(str::to_owned).collect()
}

fn permissions_of(host: &Host, path: &str) -> Permissions {
    let info = host.files().lstat(path, &Credentials::root()).unwrap();
    info.permissions()
}

/// Remplace un fichier, comme le ferait root pendant la partie.
fn rewrite(world: &mut World, path: &str, content: &str) {
    let id = world.resolve_host("web01", None).unwrap();
    let author = Author::world(START_MS + 1_000);
    let files = world.host_mut(id).files_mut();
    files
        .write(path, content, WriteMode::Replace, FILE_MODE, &author)
        .unwrap();
}

#[test]
fn les_numeros_imposes_sont_reserves_et_les_groupes_crees_au_besoin() {
    let world = host_with(
        [
            Account::new("lea", "a").with_groups(["projet", "sudo", "projet"]),
            Account::new("max", "b").with_uid(1000),
            Account::new("zoe", "c").with_gid(1000),
            Account::new("appli", "")
                .with_uid(990)
                .with_gid(990)
                .with_home("/opt/appli")
                .with_shell("/usr/sbin/nologin"),
            Account::new("root", "R00t").with_groups(["projet"]),
            Account::new("lea", "double"),
            Account::new("daemon", "x"),
        ],
        &[],
    );
    let host = web01(&world);
    assert_eq!(
        added_lines(host, "/etc/passwd", 6),
        [
            "lea:x:1001:1001:lea,,,:/home/lea:/bin/bash",
            "max:x:1000:1000:max,,,:/home/max:/bin/bash",
            "zoe:x:1002:1000:zoe,,,:/home/zoe:/bin/bash",
            "appli:x:990:990:appli,,,:/opt/appli:/usr/sbin/nologin",
        ]
    );
    assert_eq!(
        added_lines(host, "/etc/group", 13),
        [
            "lea:x:1001:",
            "max:x:1000:",
            "appli:x:990:",
            "projet:x:1003:lea,root",
        ]
    );
    let shadow = host.read_text("/etc/shadow").unwrap();
    let hash = |user: &str| {
        let line = shadow.lines().find(|line| line.starts_with(user)).unwrap();
        line.split(':').nth(1).unwrap().to_owned()
    };
    assert!(hash("root").starts_with("$y$j9T$"));
    assert_eq!(
        (hash("appli").as_str(), hash("daemon").as_str()),
        ("!", "*")
    );
    let lea = Credentials::new("lea", 1001, 1001, vec![1001, 27, 1003]);
    assert_eq!(host.users().credentials_of("lea"), Some(lea));
}

#[test]
fn un_compte_verrouille_ou_inconnu_n_a_pas_de_mot_de_passe() {
    let world = host_with([Account::new("lea", "a"), Account::new("appli", "")], &[]);
    let host = web01(&world);
    assert_eq!(host.password_of("lea"), Some("a"));
    assert_eq!(host.password_of("appli"), None);
    assert_eq!(host.password_of("root"), None);
    let kali = world.host(world.attacker());
    assert_eq!(kali.password_of("recrue"), Some("recrue"));
}

#[test]
fn le_compte_du_joueur_decrit_par_la_mission_est_garde() {
    let machine = player_machine().account(Account::new("recrue", "autre"));
    let world = World::new(SimClock::new(START_MS), machine, vec![]).unwrap();
    let kali = world.host(world.attacker());
    assert_eq!(kali.password_of("recrue"), Some("autre"));
    assert_eq!(world.player().groups(), [1000]);
}

#[test]
fn un_dossier_personnel_est_a_son_compte_et_ses_cles_sont_fermees() {
    let ssh = "/home/deploy/.ssh";
    let world = host_with(
        [
            Account::new("deploy", "x"),
            Account::new("appli", "").with_home("/opt/appli"),
            Account::new("root", "y"),
            Account::new("absent", "z"),
        ],
        &[
            ("/home/deploy/notes.txt", ""),
            ("/home/deploy/.ssh/authorized_keys", ""),
            ("/home/deploy/.ssh/id_ed25519", ""),
            ("/home/deploy/.ssh/id_ed25519.pub", ""),
            ("/home/deploy/.ssh/config", ""),
            ("/opt/appli/app.conf", ""),
            ("/root/flag.txt", ""),
        ],
    );
    let host = web01(&world);
    let owned = |mode| Permissions::new(1000, 1000, mode);
    let modes = [
        ("/home/deploy".to_owned(), 0o750),
        ("/home/deploy/notes.txt".to_owned(), 0o644),
        (ssh.to_owned(), 0o700),
        (format!("{ssh}/authorized_keys"), 0o600),
        (format!("{ssh}/id_ed25519"), 0o600),
        (format!("{ssh}/id_ed25519.pub"), 0o644),
        (format!("{ssh}/config"), 0o644),
    ];
    for (path, mode) in modes {
        assert_eq!(permissions_of(host, &path), owned(mode), "{path}");
    }
    let of_root = |mode| Permissions::new(0, 0, mode);
    assert_eq!(permissions_of(host, "/opt/appli/app.conf"), of_root(0o644));
    assert_eq!(permissions_of(host, "/root/flag.txt"), of_root(0o644));
    assert_eq!(permissions_of(host, "/root"), of_root(0o700));
    let absent = host.files().lstat("/home/absent", &Credentials::root());
    assert_eq!(absent, Err(VfsError::NotFound));
}

#[test]
fn les_noms_viennent_des_fichiers_de_comptes_sinon_les_numeros() {
    let world = host_with([Account::new("lea", "a")], &[]);
    let users = web01(&world).users();
    assert_eq!(users.user_name(1000), "lea");
    assert_eq!(users.user_name(4242), "4242");
    assert_eq!(users.group_name(42), "shadow");
    assert_eq!(users.group_name(4242), "4242");
    let lea = users.find_user("lea").unwrap();
    let described = (lea.name(), lea.uid(), lea.home(), lea.shell());
    assert_eq!(described, ("lea", 1000, "/home/lea", "/bin/bash"));
    assert_eq!(users.find_group("sudo").map(Group::gid), Some(27));
    assert!(users.find_user("max").is_none() && users.find_group("max").is_none());
}

#[test]
fn les_fichiers_de_comptes_sont_relus_quand_ils_changent() {
    let mut world = host_with([Account::new("lea", "a")], &[]);
    let passwd = "lea:x:0:0::/tmp:/bin/sh\nmax:x:7:8:::\nmal formée\ntrop:x:4294967296:0:::\n";
    rewrite(&mut world, "/etc/passwd", passwd);
    rewrite(&mut world, "/etc/group", "lea:x:0:\nx:x:9:max,,lea\n");
    let users = web01(&world).users();
    let lea = Credentials::new("lea", 0, 0, vec![0, 9]);
    assert_eq!(users.credentials_of("lea"), Some(lea));
    let max = Credentials::new("max", 7, 8, vec![8, 9]);
    assert_eq!(users.credentials_of("max"), Some(max));
    assert_eq!(users.credentials_of("trop"), None);
    assert_eq!(users.credentials_of("root"), Some(Credentials::root()));

    let id = world.resolve_host("web01", None).unwrap();
    let files = world.host_mut(id).files_mut();
    files.remove("/etc/passwd", &Author::world(0)).unwrap();
    assert_eq!(web01(&world).users().credentials_of("lea"), None);
}

/// Une même lecture est partagée tant que les deux fichiers n'ont pas changé.
#[test]
fn les_comptes_ne_sont_relus_que_si_un_fichier_a_change() {
    let mut world = host_with([Account::new("lea", "a")], &[]);
    let id = world.resolve_host("web01", None).unwrap();
    let author = Author::world(START_MS);
    let mut last = web01(&world).users();
    let mut rereads = |change: &dyn Fn(&mut Vfs, &Author<'_>) -> Result<(), VfsError>| {
        change(world.host_mut(id).files_mut(), &author).unwrap();
        let users = web01(&world).users();
        let is_same = Rc::ptr_eq(&users, &last);
        assert!(Rc::ptr_eq(&users, &web01(&world).users()));
        last = users;
        !is_same
    };
    let (replace, append) = (WriteMode::Replace, WriteMode::Append);
    assert!(!rereads(
        &|files, by| files.write("/tmp/x", "a", replace, 0o644, by)
    ));
    assert!(!rereads(&|files, by| files.set_mode(
        "/etc/passwd",
        0o600,
        by
    )));
    assert!(!rereads(&|files, by| files.write(
        "/etc/group",
        "",
        append,
        0o644,
        by
    )));
    assert!(rereads(&|files, by| files.write(
        "/etc/group",
        "a:x:1:\n",
        append,
        0o644,
        by
    )));
    assert!(rereads(&|files, by| files.write(
        "/etc/passwd",
        "a",
        replace,
        0o644,
        by
    )));
    assert!(rereads(&|files, by| files.write(
        "/etc/passwd",
        "b",
        replace,
        0o644,
        by
    )));
    assert!(rereads(&|files, by| files.remove("/etc/passwd", by)));
    assert!(rereads(&|files, by| files.write(
        "/etc/passwd",
        "b",
        replace,
        0o644,
        by
    )));
    // Un autre fichier prend sa place, puis un lien.
    assert!(rereads(&|files, by| files.rename(
        "/tmp/x",
        "/etc/passwd",
        by
    )));
    assert!(rereads(&|files, by| files.rename(
        "/etc/passwd",
        "/tmp/y",
        by
    )));
    assert!(rereads(&|files, by| files.symlink(
        "/tmp/y",
        "/etc/passwd",
        by
    )));
    assert!(rereads(
        &|files, by| files.write("/tmp/y", "c", append, 0o644, by)
    ));
}

#[test]
fn relire_les_comptes_parcourt_toujours_les_memes_chemins() {
    let world = host_with([], &[]);
    let host = web01(&world);
    let steps = || {
        let before = host.files().steps();
        host.users();
        host.files().steps() - before
    };
    assert_eq!(
        [steps(), steps()],
        [4, 4],
        "comme dans le moteur TypeScript"
    );
}

/// Les lire coûte bien plus que leur texte : leurs champs sont copiés, puis triés. Les retrouver ne coûte rien.
#[test]
fn des_comptes_inchanges_ne_sont_lus_qu_une_fois() {
    for (path, line, cost) in [
        ("/etc/passwd", "u:x:1:1:::\n", 48),
        ("/etc/group", "g:x:1:a,a,a,a,a,a,a,a\n", 48),
        ("/etc/group", ":\n", 8),
        ("/etc/group", "\n", 0),
    ] {
        let text = line.repeat(10_000);
        let world = host_with([], &[(path, &text)]);
        let host = web01(&world);
        let (_, first) = host.users_and_work();
        assert!(
            first >= 10_000 * (6 * line.trim_end().len() as u64 + cost),
            "{first}"
        );
        assert_eq!(host.users_and_work().1, 0);
    }
}

/// De deux comptes du même nom ou du même numéro, le premier du fichier l'emporte ; un utilisateur n'a chaque groupe qu'une
/// fois, dans l'ordre du fichier.
#[test]
fn les_comptes_en_double_sont_departages_par_l_ordre_du_fichier() {
    let passwd = "b:x:7:1::/b1:\na:x:7:2::/a:\nb:x:8:3::/b2:\n";
    let group = "z:x:5:b\ny:x:4:a,b,b\nz:x:3:b\nx:x:5:b\nw:x:1:,b,\nba:x:6:ab,ba,B\n";
    let world = host_with([], &[("/etc/passwd", passwd), ("/etc/group", group)]);
    let users = web01(&world).users();
    assert_eq!(users.find_user("b").map(User::home), Some("/b1"));
    assert_eq!(users.user_name(7), "b");
    assert_eq!(users.user_name(8), "b");
    assert_eq!(users.find_group("z").map(Group::gid), Some(5));
    assert_eq!([users.group_name(5), users.group_name(3)], ["z", "z"]);
    let b = Credentials::new("b", 7, 1, vec![1, 5, 4, 3]);
    assert_eq!(users.credentials_of("b"), Some(b));
    let a = Credentials::new("a", 7, 2, vec![2, 4]);
    assert_eq!(users.credentials_of("a"), Some(a));
}
