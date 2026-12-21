use super::*;

#[test]
fn cree_les_dossiers_parents_et_lit_les_fichiers() {
    let vfs = vfs_with(&[("/home/recrue/mission.txt", "x")]);
    let kind = |path| vfs.stat(path, &root()).map(|info| info.kind());
    assert_eq!(kind("/home"), Ok(NodeKind::Directory));
    assert_eq!(kind("/home/recrue/mission.txt"), Ok(NodeKind::File));
    assert_eq!(kind("/nope"), Err(VfsError::NotFound));
    assert_eq!(vfs.read("/home/recrue/mission.txt", &root()), Ok("x"));
}

#[test]
fn signale_les_erreurs_du_noyau() {
    let mut vfs = vfs_with(&[("/d/f", "x")]);
    assert_eq!(vfs.read("/d", &root()), Err(VfsError::IsADirectory));
    assert_eq!(vfs.read("/nope", &root()), Err(VfsError::NotFound));
    assert_eq!(vfs.read("/d/f/x", &root()), Err(VfsError::NotADirectory));
    assert_eq!(vfs.list("/d/f", &root()), Err(VfsError::NotADirectory));
    assert_eq!(vfs.put("/d", "x"), Err(VfsError::IsADirectory));
    assert_eq!(vfs.put("/", "x"), Err(VfsError::IsADirectory));
    assert_eq!(vfs.put("/absent/a", "x"), Err(VfsError::NotFound));
    assert_eq!(vfs.make_all("/d/f"), Err(VfsError::AlreadyExists));
    assert_eq!(vfs.make_all("/d/f/x"), Err(VfsError::NotADirectory));
}

#[test]
fn les_messages_sont_ceux_des_outils_gnu() {
    let messages = [
        (VfsError::NotFound, "No such file or directory"),
        (VfsError::IsADirectory, "Is a directory"),
        (VfsError::NotADirectory, "Not a directory"),
        (VfsError::AlreadyExists, "File exists"),
        (VfsError::NoSpaceLeft, "No space left on device"),
        (VfsError::PermissionDenied, "Permission denied"),
        (VfsError::TooManyLinks, "Too many levels of symbolic links"),
        (VfsError::NameTooLong, "File name too long"),
        (VfsError::NotPermitted, "Operation not permitted"),
        (VfsError::DirectoryNotEmpty, "Directory not empty"),
        (VfsError::InvalidArgument, "Invalid argument"),
        (VfsError::Busy, "Device or resource busy"),
    ];
    for (error, message) in messages {
        assert_eq!(error.message(), message);
        assert_eq!(error.to_string(), message);
    }
}

#[test]
fn liste_les_noms_tries() {
    let vfs = vfs_with(&[("/d/b", "1"), ("/d/a", "2"), ("/d/B", "3")]);
    assert_eq!(vfs.list("/d", &root()), Ok(vec!["B", "a", "b"]));
}

#[test]
fn ecrire_remplace_le_contenu_et_garde_les_droits() {
    let mut vfs = vfs_with(&[("/tmp/a", "ancien")]);
    let permissions = Permissions::new(1001, 1001, 0o600);
    vfs.set_permissions("/tmp/a", permissions).unwrap();
    vfs.put("/tmp/a", "neuf").unwrap();
    assert_eq!(vfs.read("/tmp/a", &root()), Ok("neuf"));
    let info = vfs.stat("/tmp/a", &root()).unwrap();
    assert_eq!(info.permissions(), permissions);
}

#[test]
fn dev_null_se_lit_vide_et_perd_ce_qu_on_y_ecrit() {
    let mut vfs = Vfs::new(CREATED_MS);
    vfs.put("/dev/null", "perdu").unwrap();
    assert_eq!(vfs.read("/dev/null", &bob()), Ok(""));
}

#[test]
fn un_texte_trop_gros_n_est_refuse_qu_a_un_fichier() {
    let mut vfs = vfs_with(&[("/d/f", "x")]);
    let too_big = "x".repeat(MAX_FILE_SIZE as usize + 1);
    assert_eq!(vfs.put("/dev/null", &too_big), Ok(()));
    assert_eq!(vfs.put("/d", &too_big), Err(VfsError::IsADirectory));
    assert_eq!(vfs.put("/d/f", &too_big), Err(VfsError::NoSpaceLeft));
    assert_eq!(vfs.put("/d/neuf", &too_big), Err(VfsError::NoSpaceLeft));
}

#[test]
fn la_place_est_bornee_par_fichier_et_par_machine() {
    let full = "é".repeat(MAX_FILE_SIZE as usize);
    let mut vfs = Vfs::new(CREATED_MS);
    let too_big = format!("{full}x");
    assert_eq!(vfs.put("/tmp/x", &too_big), Err(VfsError::NoSpaceLeft));
    for i in 0..MAX_TOTAL_SIZE / MAX_FILE_SIZE {
        vfs.put(&format!("/tmp/{i}"), &full).unwrap();
    }
    assert_eq!(vfs.put("/tmp/x", "x"), Err(VfsError::NoSpaceLeft));
    // Réécrire un fichier libère d'abord sa place.
    vfs.put("/tmp/0", &full).unwrap();
    vfs.put("/tmp/0", "").unwrap();
    assert_eq!(vfs.put("/tmp/x", "x"), Ok(()));
}

#[test]
fn le_nombre_de_noeuds_est_borne() {
    let mut vfs = Vfs::new(CREATED_MS);
    // `/tmp`, `/dev` et `/dev/null` existent déjà.
    for i in 3..MAX_NODES {
        vfs.put(&format!("/tmp/{i}"), "").unwrap();
    }
    assert_eq!(vfs.put("/tmp/x", ""), Err(VfsError::NoSpaceLeft));
}

#[test]
fn refuse_les_noms_et_les_chemins_trop_longs() {
    let mut vfs = Vfs::new(CREATED_MS);
    let path = |name: &str| format!("/tmp/{name}");
    let long = Err(VfsError::NameTooLong);
    assert_eq!(vfs.put(&path(&"a".repeat(256)), ""), long);
    assert_eq!(vfs.put(&path(&"é".repeat(128)), ""), long);
    assert_eq!(vfs.put(&path(&"a/".repeat(2048)), ""), long);
    assert_eq!(vfs.put(&path(&"a".repeat(255)), ""), Ok(()));
}

#[test]
fn un_slash_final_exige_un_dossier() {
    let vfs = vfs_with(&[("/d/f", "x")]);
    let check = |operand, path| vfs.check_trailing_slash(operand, path, &root());
    assert_eq!(check("f/", "/d/f"), Err(VfsError::NotADirectory));
    assert_eq!(check("f", "/d/f"), Ok(()));
    assert_eq!(check("d/", "/d"), Ok(()));
    assert_eq!(check("/", "/"), Ok(()));
    // L'erreur viendra de l'opération elle-même.
    assert_eq!(check("absent/", "/absent"), Ok(()));
}

#[test]
fn ajouter_a_la_fin_ne_recompte_que_l_ajout() {
    let mut vfs = Vfs::new(CREATED_MS);
    vfs.append_as("/tmp/a", "é", &bob()).unwrap();
    vfs.append_as("/tmp/a", "🔑\n", &bob()).unwrap();
    assert_eq!(vfs.read("/tmp/a", &bob()), Ok("é🔑\n"));
    assert_eq!(vfs.used_space(), 3);
    assert_eq!(vfs.info("/tmp/a").size(), 7);

    let almost_full = "x".repeat(MAX_FILE_SIZE as usize - 3);
    vfs.append_as("/tmp/a", &almost_full, &bob()).unwrap();
    let refused = vfs.append_as("/tmp/a", "x", &bob());
    assert_eq!(refused, Err(VfsError::NoSpaceLeft));
    assert_eq!(vfs.used_space(), MAX_FILE_SIZE);
}

#[test]
fn les_composants_parcourus_sont_comptes_liens_compris() {
    let mut vfs = vfs_with(&[("/a/b/c/f", "x")]);
    vfs.link("/a/b", "/a/l").unwrap();
    let steps = |path| {
        let before = vfs.steps();
        let _ = vfs.stat(path, &root());
        vfs.steps() - before
    };
    assert_eq!(steps("/"), 0);
    assert_eq!(steps("/a/b/c"), 3);
    assert_eq!(steps("/a/l/c"), 5);
    assert_eq!(steps("/a/absent/x"), 2);
}

/// Le dossier est parcouru, pas le nom qu'on y crée ou qu'on en retire : le travail d'une ligne est ainsi le même que
/// dans le moteur TypeScript.
#[test]
fn une_ecriture_ne_compte_que_les_composants_du_dossier() {
    let mut vfs = vfs_with(&[("/a/b/f", "x")]);
    vfs.link("b/f", "/a/l").unwrap();
    let mut steps = |change: &dyn Fn(&mut Vfs) -> Result<(), VfsError>| {
        let before = vfs.steps();
        change(&mut vfs).unwrap();
        vfs.steps() - before
    };
    assert_eq!(steps(&|vfs| vfs.put("/a/b/f", "y")), 2);
    // `/a`, puis de nouveau `/a` et `b`.
    assert_eq!(steps(&|vfs| vfs.put("/a/l", "y")), 3);
    assert_eq!(steps(&|vfs| vfs.rename("/a/b/f", "/g", &world())), 2);
    assert_eq!(steps(&|vfs| vfs.remove("/g", &world())), 0);
    assert_eq!(steps(&|vfs| vfs.set_mode("/a/b", 0o700, &world())), 2);
}
