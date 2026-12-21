use super::*;

#[test]
fn les_noeuds_du_monde_sont_a_root_et_dates_de_sa_creation() {
    let vfs = vfs_with(&[("/srv/a.txt", "abc"), ("/srv/e", "é")]);
    let info = |path| vfs.stat(path, &root()).unwrap();
    assert_eq!(
        info("/srv/a.txt").permissions(),
        Permissions::new(0, 0, 0o644)
    );
    assert_eq!(info("/srv").permissions(), Permissions::new(0, 0, 0o755));
    assert_eq!(info("/tmp").permissions(), Permissions::new(0, 0, 0o1777));
    assert_eq!(
        info("/dev/null").permissions(),
        Permissions::new(0, 0, 0o666)
    );
    assert_eq!(info("/srv/a.txt").mtime_ms(), CREATED_MS);
    assert_eq!(info("/srv/a.txt").size(), 3);
    assert_eq!(info("/srv/e").size(), 2, "taille en octets UTF-8");
    assert_eq!(info("/srv").size(), 4096);
    assert_eq!(info("/dev/null").size(), 0);
}

#[test]
fn un_noeud_cree_par_le_monde_prend_le_proprietaire_du_dossier() {
    let mut vfs = vfs_with_private_home();
    vfs.put("/home/alice/depose", "x").unwrap();
    vfs.link("/etc", "/home/alice/lien").unwrap();
    let info = vfs.stat("/home/alice/depose", &root()).unwrap();
    assert_eq!(info.permissions(), Permissions::new(1001, 1001, 0o644));
    let link = vfs.lstat("/home/alice/lien", &root()).unwrap();
    assert_eq!(link.permissions(), Permissions::new(1001, 1001, 0o777));
}

#[test]
fn lire_lister_et_traverser_sont_refuses_aux_autres_mais_pas_a_root() {
    let mut vfs = vfs_with_private_home();
    let denied = VfsError::PermissionDenied;
    assert_eq!(vfs.read("/home/alice/secret", &bob()), Err(denied));
    assert_eq!(vfs.list("/home/alice", &bob()), Err(denied));
    assert_eq!(vfs.stat("/home/alice/secret", &bob()), Err(denied));
    assert_eq!(vfs.stat("/home/alice/absent", &bob()), Err(denied));
    assert_eq!(vfs.read("/home/alice/secret", &alice()), Ok("s"));
    assert_eq!(vfs.read("/home/alice/secret", &root()), Ok("s"));
    assert_eq!(vfs.list("/home/alice", &root()), Ok(vec!["secret"]));

    // Dossier lisible mais pas traversable : les noms, sans le contenu.
    let readable = Permissions::new(1001, 1001, 0o704);
    vfs.set_permissions("/home/alice", readable).unwrap();
    assert_eq!(vfs.list("/home/alice", &bob()), Ok(vec!["secret"]));
    assert_eq!(vfs.read("/home/alice/secret", &bob()), Err(denied));
}

#[test]
fn un_dossier_illisible_est_refuse_avant_d_etre_reconnu() {
    let vfs = vfs_with_private_home();
    let result = vfs.read("/home/alice", &bob());
    assert_eq!(result, Err(VfsError::PermissionDenied));
}
