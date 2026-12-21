use std::ops::ControlFlow;

use super::*;

#[test]
fn ecrire_demande_un_droit_sur_le_fichier_ou_sur_le_dossier_pour_creer() {
    let mut vfs = vfs_with_private_home();
    let denied = Err(VfsError::PermissionDenied);
    assert_eq!(vfs.put_as("/srv/a.txt", "x", &bob()), denied);
    assert_eq!(vfs.put_as("/srv/nouveau", "x", &bob()), denied);
    assert_eq!(vfs.make_as("/srv/d", &bob()), denied);
    let deep = vfs.create_directories("/srv/d/e", 0o755, 0o755, &later(&bob()));
    assert_eq!(deep, denied);

    let shared = Permissions::new(0, 50, 0o664);
    vfs.set_permissions("/srv/a.txt", shared).unwrap();
    vfs.append_as("/srv/a.txt", "y", &bob()).unwrap();
    assert_eq!(vfs.read("/srv/a.txt", &bob()), Ok("abcy"));
}

#[test]
fn un_noeud_cree_appartient_a_son_auteur_et_porte_la_date_du_moment() {
    let mut vfs = Vfs::new(CREATED_MS);
    let bob = bob();
    let author = later(&bob);
    vfs.write("/tmp/b", "x", WriteMode::Replace, 0o640, &author)
        .unwrap();
    vfs.create_directory("/tmp/d", 0o700, &author).unwrap();
    vfs.symlink("b", "/tmp/l", &author).unwrap();
    for (path, mode) in [("/tmp/b", 0o640), ("/tmp/d", 0o700), ("/tmp/l", 0o777)] {
        let info = vfs.info(path);
        assert_eq!(info.permissions(), Permissions::new(1002, 1002, mode));
        assert_eq!(info.mtime_ms(), LATER_MS);
    }
    assert_eq!(vfs.info("/tmp").mtime_ms(), LATER_MS);
    assert_eq!(vfs.info("/").mtime_ms(), CREATED_MS);
}

#[test]
fn ecrire_change_la_date_du_fichier_mais_pas_celle_du_dossier() {
    let mut vfs = vfs_with(&[("/d/f", "x")]);
    let date = |vfs: &Vfs, path| vfs.info(path).mtime_ms();
    vfs.append_as("/d/f", "", &root()).unwrap();
    assert_eq!(
        date(&vfs, "/d/f"),
        CREATED_MS,
        "un ajout vide ne change rien"
    );
    vfs.append_as("/d/f", "y", &root()).unwrap();
    assert_eq!(date(&vfs, "/d/f"), LATER_MS);
    assert_eq!(date(&vfs, "/d"), CREATED_MS);
}

#[test]
fn un_dossier_setgid_donne_son_groupe_et_son_bit_aux_dossiers() {
    let mut vfs = Vfs::new(CREATED_MS);
    vfs.make_all("/srv/projet").unwrap();
    let shared = Permissions::new(0, 50, 0o2777);
    vfs.set_permissions("/srv/projet", shared).unwrap();
    let alice = alice();
    let author = later(&alice);
    vfs.put_as("/srv/projet/f", "", &alice).unwrap();
    vfs.make_as("/srv/projet/d", &alice).unwrap();
    vfs.symlink("f", "/srv/projet/l", &author).unwrap();
    let permissions = |path| vfs.info(path).permissions();
    let expected = Permissions::new(1001, 50, 0o644);
    assert_eq!(permissions("/srv/projet/f"), expected);
    let expected = Permissions::new(1001, 50, 0o2755);
    assert_eq!(permissions("/srv/projet/d"), expected);
    let own_group = Permissions::new(1001, 1001, 0o777);
    assert_eq!(permissions("/srv/projet/l"), own_group);
}

#[test]
fn un_dossier_se_cree_dans_un_dossier_existant() {
    let mut vfs = vfs_with(&[("/srv/f", "")]);
    assert_eq!(vfs.info("/srv").links(), 2);
    assert_eq!(vfs.make_as("/srv/a/b", &root()), Err(VfsError::NotFound));
    assert_eq!(vfs.make_as("/srv/a", &root()), Ok(()));
    assert_eq!(vfs.info("/srv").links(), 3);
    for taken in ["/srv/a", "/srv/f", "/"] {
        let refused = vfs.make_as(taken, &root());
        assert_eq!(refused, Err(VfsError::AlreadyExists), "{taken}");
    }
}

#[test]
fn les_dossiers_intermediaires_ont_leurs_propres_droits() {
    let mut vfs = Vfs::new(CREATED_MS);
    vfs.create_directories("/tmp/a/b/c", 0o700, 0o711, &later(&bob()))
        .unwrap();
    let mode = |path| vfs.info(path).permissions().mode();
    let modes = [mode("/tmp/a"), mode("/tmp/a/b"), mode("/tmp/a/b/c")];
    assert_eq!(modes, [0o711, 0o711, 0o700]);
}

/// Pile bien plus petite que celle du navigateur : aucun parcours ne doit y empiler les dossiers. Le fil ne sert qu'à
/// la choisir.
#[test]
#[allow(clippy::disallowed_types)]
fn deux_mille_dossiers_emboites_tiennent_dans_une_petite_pile() {
    let thread = std::thread::Builder::new().stack_size(128 * 1024);
    thread.spawn(use_deep_directories).unwrap().join().unwrap();
}

fn use_deep_directories() {
    let mut vfs = Vfs::new(CREATED_MS);
    let deep = "/a".repeat(2000);
    vfs.make_all(&deep).unwrap();
    vfs.assign_tree("/a", 7, 7).unwrap();
    let tree = vfs.paths_in("/a").unwrap();
    assert_eq!((tree.len(), tree.last()), (2000, Some(&deep)));
    let info = vfs.info(&deep);
    assert_eq!(info.permissions().owner(), 7);
    assert_eq!(vfs.path_of(info.ino()).as_ref(), Some(&deep));
    let inside = format!("{}/x", &deep[..deep.len() - 2]);
    let moved = vfs.rename("/a", &inside, &world());
    assert_eq!(moved, Err(VfsError::InvalidArgument));
    vfs.remove_directory(&deep, &world()).unwrap();
    assert_eq!(vfs.node_count(), 3 + 1999);
}

#[test]
fn un_arbre_se_parcourt_dossier_d_abord_et_sans_suivre_les_liens() {
    let mut vfs = vfs_with(&[("/d/b/f", ""), ("/d/b-c", ""), ("/d/a", "")]);
    vfs.link("/tmp", "/d/z").unwrap();
    let tree = vfs.paths_in("/d").unwrap();
    assert_eq!(tree, ["/d", "/d/a", "/d/b", "/d/b/f", "/d/b-c", "/d/z"]);
    assert_eq!(vfs.paths_in("/d/z").unwrap(), ["/d/z"]);
    assert_eq!(vfs.paths_in("/absent"), Err(VfsError::NotFound));
}

#[test]
fn un_parcours_montre_la_profondeur_et_s_arrete_a_la_demande() {
    let vfs = vfs_with(&[("/d/b/f", "x"), ("/d/c", "")]);
    let mut seen = Vec::new();
    let stopped = vfs.visit_tree("/", |entry| {
        seen.push((entry.name().to_owned(), entry.depth()));
        match entry.info().size() {
            1 => ControlFlow::Break(entry.real_path()),
            _ => ControlFlow::Continue(()),
        }
    });
    assert_eq!(stopped, Ok(ControlFlow::Break("/d/b/f".to_owned())));
    let expected = [("", 0), ("d", 1), ("b", 2), ("f", 3)];
    assert_eq!(seen, expected.map(|(name, depth)| (name.to_owned(), depth)));
}
