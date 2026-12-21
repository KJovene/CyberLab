use super::*;

const PATH: &str = "/home/alice/secret";

fn mode_of(vfs: &Vfs, path: &str) -> u32 {
    vfs.info(path).permissions().mode()
}

#[test]
fn changer_les_droits_est_reserve_au_proprietaire_et_a_root() {
    let mut vfs = vfs_with_private_home();
    let refused = vfs.set_mode("/srv/a.txt", 0o600, &later(&bob()));
    assert_eq!(refused, Err(VfsError::NotPermitted));
    vfs.set_mode(PATH, 0o640, &later(&alice())).unwrap();
    assert_eq!(mode_of(&vfs, PATH), 0o640);
    assert_eq!(
        vfs.info(PATH).mtime_ms(),
        CREATED_MS,
        "la date ne change pas"
    );
}

#[test]
fn setgid_est_retire_sans_erreur_a_qui_n_est_pas_du_groupe() {
    let mut vfs = vfs_with_private_home();
    let set = |vfs: &mut Vfs, path: &str, who: &Credentials| {
        vfs.set_mode(path, 0o2755, &later(who)).unwrap();
        mode_of(vfs, path)
    };
    assert_eq!(set(&mut vfs, PATH, &alice()), 0o2755);
    let foreign = Permissions::new(1001, 50, 0o644);
    vfs.set_permissions(PATH, foreign).unwrap();
    assert_eq!(set(&mut vfs, PATH, &alice()), 0o755);
    assert_eq!(set(&mut vfs, PATH, &root()), 0o2755);
    let foreign = Permissions::new(1001, 50, 0o755);
    vfs.set_permissions("/home/alice", foreign).unwrap();
    assert_eq!(
        set(&mut vfs, "/home/alice", &alice()),
        0o2755,
        "un dossier le garde"
    );
}

#[test]
fn seul_root_change_le_proprietaire_et_le_groupe_est_un_des_siens() {
    let mut vfs = vfs_with_private_home();
    let mut give = |owner, group, who: &Credentials| {
        vfs.set_owner(PATH, owner, group, FinalLink::Follow, &later(who))?;
        let permissions = vfs.info(PATH).permissions();
        Ok((permissions.owner(), permissions.group()))
    };
    let refused = Err(VfsError::NotPermitted);
    assert_eq!(give(Some(1002), None, &alice()), refused);
    assert_eq!(give(None, Some(50), &alice()), refused);
    assert_eq!(give(Some(1001), Some(1001), &alice()), Ok((1001, 1001)));
    assert_eq!(give(Some(1002), None, &root()), Ok((1002, 1001)));
    assert_eq!(
        give(None, None, &alice()),
        refused,
        "même sans rien changer"
    );

    vfs.set_mode("/home/alice", 0o755, &later(&alice()))
        .unwrap();
    let to_a_group_of_bob = vfs.set_owner(PATH, None, Some(50), FinalLink::Follow, &later(&bob()));
    assert_eq!(to_a_group_of_bob, Ok(()));
}

#[test]
fn un_fichier_donne_perd_setuid_et_setgid_s_il_est_executable_par_son_groupe() {
    let mut vfs = vfs_with_private_home();
    let mut after = |path: &str, mode: u32, owner: Option<u32>| {
        vfs.set_mode(path, mode, &later(&root())).unwrap();
        vfs.set_owner(path, owner, None, FinalLink::Follow, &later(&root()))
            .unwrap();
        mode_of(&vfs, path)
    };
    assert_eq!(after("/srv/a.txt", 0o4755, Some(1001)), 0o755);
    assert_eq!(after("/srv/a.txt", 0o6755, Some(1001)), 0o755);
    assert_eq!(after("/srv/a.txt", 0o6745, Some(1001)), 0o2745);
    assert_eq!(
        after("/srv/a.txt", 0o6755, None),
        0o6755,
        "rien n'est donné"
    );
    assert_eq!(after("/srv", 0o2755, Some(1001)), 0o2755, "un dossier");
}

#[test]
fn donner_un_lien_ou_ce_qu_il_designe() {
    let mut vfs = vfs_with(&[("/srv/a", "")]);
    vfs.link("a", "/srv/l").unwrap();
    let owner_of = |vfs: &Vfs, path| vfs.info(path).permissions().owner();
    vfs.set_owner("/srv/l", Some(7), None, FinalLink::Keep, &world())
        .unwrap();
    assert_eq!((owner_of(&vfs, "/srv/l"), owner_of(&vfs, "/srv/a")), (7, 0));
    vfs.set_owner("/srv/l", Some(8), None, FinalLink::Follow, &world())
        .unwrap();
    assert_eq!((owner_of(&vfs, "/srv/l"), owner_of(&vfs, "/srv/a")), (7, 8));
}

#[test]
fn imposer_une_date_est_reserve_au_proprietaire_et_a_root() {
    let mut vfs = vfs_with(&[("/srv/a", "")]);
    vfs.set_mode("/srv/a", 0o666, &world()).unwrap();
    let refused = vfs.set_mtime("/srv/a", 5, &later(&bob()));
    assert_eq!(refused, Err(VfsError::NotPermitted));
    vfs.set_mtime("/srv/a", 5, &world()).unwrap();
    assert_eq!(vfs.info("/srv/a").mtime_ms(), 5);
}

#[test]
fn toucher_cree_ou_date_selon_les_droits_de_linux() {
    let mut vfs = vfs_with_private_home();
    let touch = |vfs: &mut Vfs, path: &str, who: &Credentials, now_ms| {
        vfs.touch(path, 0o600, &Author::new(who, now_ms))
    };
    let new = "/home/alice/neuf";
    assert_eq!(touch(&mut vfs, new, &alice(), 10), Ok(true));
    let info = vfs.info(new);
    assert_eq!(info.permissions(), Permissions::new(1001, 1001, 0o600));
    assert_eq!((info.mtime_ms(), info.size()), (10, 0));
    assert_eq!(touch(&mut vfs, new, &alice(), 20), Ok(false));
    assert_eq!(vfs.info(new).mtime_ms(), 20);
    assert_eq!(vfs.info("/home/alice").mtime_ms(), 10);

    let denied = Err(VfsError::PermissionDenied);
    assert_eq!(touch(&mut vfs, "/srv/a.txt", &bob(), 30), denied);
    assert_eq!(touch(&mut vfs, "/srv/neuf", &bob(), 30), denied);
    let absent = touch(&mut vfs, "/nulle/part", &bob(), 30);
    assert_eq!(absent, Err(VfsError::NotFound));
    let everything = touch(&mut vfs, "/", &root(), 30);
    assert_eq!(everything, Err(VfsError::IsADirectory));
}
