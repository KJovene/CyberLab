use super::*;

#[test]
fn supprimer_un_fichier_libere_sa_place_mais_un_dossier_est_refuse() {
    let mut vfs = vfs_with(&[("/d/a", "éx")]);
    let remove = |vfs: &mut Vfs, path: &str| vfs.remove(path, &world());
    assert_eq!((vfs.used_space(), vfs.node_count()), (2, 5));
    assert_eq!(remove(&mut vfs, "/d/a"), Ok(()));
    assert_eq!((vfs.used_space(), vfs.node_count()), (0, 4));
    assert_eq!(remove(&mut vfs, "/d/a"), Err(VfsError::NotFound));
    for directory in ["/d", "/", "/d/."] {
        let refused = remove(&mut vfs, directory);
        assert_eq!(refused, Err(VfsError::IsADirectory), "{directory}");
    }
}

#[test]
fn supprimer_un_lien_laisse_ce_qu_il_designe() {
    let mut vfs = vfs_with(&[("/srv/a", "x")]);
    vfs.link("a", "/srv/l").unwrap();
    assert_eq!(vfs.used_space(), 2);
    vfs.remove("/srv/l", &world()).unwrap();
    assert_eq!(vfs.read("/srv/a", &root()), Ok("x"));
    assert_eq!(vfs.used_space(), 1);
}

#[test]
fn la_place_d_un_noeud_supprime_ressert_mais_pas_son_numero() {
    let mut vfs = Vfs::new(CREATED_MS);
    vfs.put("/tmp/a", "ancien").unwrap();
    let old = vfs.info("/tmp/a").ino();
    vfs.remove("/tmp/a", &world()).unwrap();
    assert_eq!(vfs.path_of(old), None);
    assert_eq!(vfs.path_of(0), None);
    vfs.put("/tmp/b", "neuf").unwrap();
    assert_eq!(vfs.info("/tmp/b").ino(), old + 1);
    assert_eq!(vfs.path_of(old + 1).as_deref(), Some("/tmp/b"));
    assert_eq!(vfs.path_of(2).as_deref(), Some("/"));
}

#[test]
fn un_dossier_plein_ne_se_supprime_pas() {
    let mut vfs = vfs_with(&[("/srv/d/f", "12345")]);
    let remove =
        |vfs: &mut Vfs, path: &str, who: &Credentials| vfs.remove_directory(path, &later(who));
    let cases = [
        ("/srv/d", VfsError::DirectoryNotEmpty),
        ("/srv/d/f", VfsError::NotADirectory),
        ("/srv/absent", VfsError::NotFound),
        ("/", VfsError::Busy),
        ("/srv/d/.", VfsError::Busy),
    ];
    for (path, error) in cases {
        assert_eq!(remove(&mut vfs, path, &root()), Err(error), "{path}");
    }
    let denied = Err(VfsError::PermissionDenied);
    assert_eq!(remove(&mut vfs, "/srv/d", &bob()), denied);
    vfs.remove("/srv/d/f", &world()).unwrap();
    assert_eq!(vfs.info("/srv").links(), 3);
    assert_eq!(remove(&mut vfs, "/srv/d", &root()), Ok(()));
    assert_eq!(vfs.info("/srv").links(), 2);
    assert_eq!(vfs.info("/srv").mtime_ms(), LATER_MS);
}

#[test]
fn dans_tmp_chacun_ne_retire_que_ce_qui_lui_appartient() {
    let mut vfs = Vfs::new(CREATED_MS);
    let (alice, bob) = (alice(), bob());
    vfs.put_as("/tmp/f", "x", &alice).unwrap();
    vfs.make_as("/tmp/d", &alice).unwrap();
    let refused = Err(VfsError::NotPermitted);
    let author = later(&bob);
    assert_eq!(vfs.remove("/tmp/f", &author), refused);
    assert_eq!(vfs.remove_directory("/tmp/d", &author), refused);
    assert_eq!(vfs.rename("/tmp/f", "/tmp/g", &author), refused);
    vfs.put_as("/tmp/b", "x", &bob).unwrap();
    assert_eq!(vfs.rename("/tmp/b", "/tmp/f", &author), refused);
    assert_eq!(vfs.remove("/tmp/b", &author), Ok(()));
    let author = later(&alice);
    assert_eq!(vfs.rename("/tmp/f", "/tmp/g", &author), Ok(()));
    assert_eq!(vfs.remove_directory("/tmp/d", &author), Ok(()));
    assert_eq!(vfs.remove("/tmp/g", &later(&root())), Ok(()));
}

/// `/a` contient un dossier et un fichier ; `/b`, un dossier vide et un plein.
fn vfs_to_move() -> Vfs {
    let mut vfs = vfs_with(&[("/a/d/f", "abc"), ("/a/x", "1")]);
    vfs.make_all("/b/vide").unwrap();
    vfs.make_all("/b/plein/sous").unwrap();
    vfs
}

#[test]
fn deplacer_un_dossier_emporte_son_contenu() {
    let mut vfs = vfs_to_move();
    let counts = |vfs: &Vfs| (vfs.used_space(), vfs.node_count());
    let before = counts(&vfs);
    let ino = vfs.info("/a/d/f").ino();
    vfs.rename("/a/d", "/b/e", &later(&root())).unwrap();
    assert_eq!(counts(&vfs), before);
    assert_eq!((vfs.info("/a").links(), vfs.info("/b").links()), (2, 5));
    assert_eq!(vfs.read("/b/e/f", &root()), Ok("abc"));
    assert_eq!(vfs.path_of(ino).as_deref(), Some("/b/e/f"));
    assert_eq!(vfs.read("/b/e/../e/f", &root()), Ok("abc"));
    for parent in ["/a", "/b"] {
        assert_eq!(vfs.info(parent).mtime_ms(), LATER_MS);
    }
    assert_eq!(vfs.info("/b/e").mtime_ms(), CREATED_MS);
}

#[test]
fn les_deplacements_refuses_sont_ceux_du_noyau() {
    let mut vfs = vfs_to_move();
    let cases = [
        ("/a/d", "/a/d/sous", VfsError::InvalidArgument),
        ("/a/d", "/a/d/f/x", VfsError::NotADirectory),
        ("/a/x", "/b/vide", VfsError::IsADirectory),
        ("/a/d", "/a/x", VfsError::NotADirectory),
        ("/a/d", "/b/plein", VfsError::DirectoryNotEmpty),
        ("/a/absent", "/b/y", VfsError::NotFound),
        ("/a/x", "/nulle/part", VfsError::NotFound),
        ("/", "/b/y", VfsError::Busy),
        ("/a/absent", "/", VfsError::Busy),
    ];
    for (from, to, error) in cases {
        let refused = vfs.rename(from, to, &later(&root()));
        assert_eq!(refused, Err(error), "{from} → {to}");
    }
    let refused = vfs.rename("/a/x", "/b/y", &later(&bob()));
    assert_eq!(refused, Err(VfsError::PermissionDenied));
    assert_eq!(vfs.rename("/a/d", "/a/d", &later(&bob())), Ok(()));
}

#[test]
fn un_noeud_deplace_remplace_celui_de_meme_sorte() {
    let mut vfs = vfs_to_move();
    vfs.put("/b/y", "123456").unwrap();
    vfs.rename("/a/x", "/b/y", &world()).unwrap();
    vfs.rename("/a/d", "/b/vide", &world()).unwrap();
    assert_eq!(vfs.read("/b/y", &root()), Ok("1"));
    assert_eq!(vfs.read("/b/vide/f", &root()), Ok("abc"));
    assert_eq!(vfs.list("/a", &root()), Ok(vec![]));
    assert_eq!((vfs.used_space(), vfs.node_count()), (4, 10));
    assert_eq!(vfs.info("/b").links(), 4);
}

#[test]
fn changer_un_dossier_de_place_demande_de_pouvoir_l_ecrire() {
    let mut vfs = Vfs::new(CREATED_MS);
    let bob = bob();
    let author = later(&bob);
    vfs.make_as("/tmp/d", &bob).unwrap();
    vfs.make_as("/tmp/e", &bob).unwrap();
    vfs.set_mode("/tmp/d", 0o500, &author).unwrap();
    let denied = Err(VfsError::PermissionDenied);
    assert_eq!(vfs.rename("/tmp/d", "/tmp/e/d", &author), denied);
    assert_eq!(vfs.rename("/tmp/d", "/tmp/f", &author), Ok(()));
}

#[test]
fn un_dossier_ne_va_pas_dans_lui_meme_meme_par_un_lien() {
    let mut vfs = vfs_to_move();
    vfs.link("/a/d", "/b/l").unwrap();
    vfs.link("a/d/..", "/m").unwrap();
    for to in ["/b/l/sous", "/m/d/sous", "/b/l/../d/sous"] {
        let refused = vfs.rename("/a/d", to, &world());
        assert_eq!(refused, Err(VfsError::InvalidArgument), "{to}");
    }
    assert_eq!(vfs.rename("/a/d", "/m/e", &world()), Ok(()));
    assert_eq!(vfs.read("/a/e/f", &root()), Ok("abc"));
}
