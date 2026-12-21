use super::*;

#[test]
fn suivis_en_lecture_en_ecriture_et_au_milieu_d_un_chemin() {
    let mut vfs = vfs_with(&[("/srv/a.txt", "abc"), ("/etc/hosts", "")]);
    vfs.link("/srv/a.txt", "/srv/lien").unwrap();
    vfs.link("../srv", "/etc/rel").unwrap();
    assert_eq!(vfs.read("/etc/rel/lien", &root()), Ok("abc"));
    let info = vfs.stat("/srv/lien", &root()).unwrap();
    assert_eq!(info.kind(), NodeKind::File);
    let link = vfs.lstat("/srv/lien", &root()).unwrap();
    assert_eq!((link.kind(), link.size()), (NodeKind::Symlink, 10));

    vfs.put("/srv/lien", "neuf").unwrap();
    assert_eq!(vfs.read("/srv/a.txt", &root()), Ok("neuf"));
    vfs.link("absent", "/srv/casse").unwrap();
    assert_eq!(vfs.read("/srv/casse", &root()), Err(VfsError::NotFound));
    vfs.put("/etc/rel/casse", "créé par le lien").unwrap();
    assert_eq!(vfs.read("/srv/absent", &root()), Ok("créé par le lien"));
}

#[test]
fn un_lien_vers_la_racine_ou_le_dossier_parent() {
    let mut vfs = vfs_with(&[("/a/b/f", "x")]);
    vfs.link("/", "/racine").unwrap();
    vfs.link("..", "/a/b/parent").unwrap();
    assert_eq!(vfs.read("/racine/a/b/f", &root()), Ok("x"));
    assert_eq!(vfs.list("/a/b/parent", &root()), Ok(vec!["b"]));
    let listed = vfs.list("/racine", &root());
    assert_eq!(listed, Ok(vec!["a", "dev", "racine", "tmp"]));
}

#[test]
fn creer_des_dossiers_a_travers_un_lien_casse_ou_une_boucle() {
    let mut vfs = Vfs::new(CREATED_MS);
    vfs.link("absent", "/tmp/casse").unwrap();
    vfs.link("boucle", "/tmp/boucle").unwrap();
    let exists = Err(VfsError::AlreadyExists);
    assert_eq!(vfs.make_all("/tmp/casse"), exists);
    assert_eq!(vfs.make_all("/tmp/casse/d"), exists);
    let looped = Err(VfsError::TooManyLinks);
    assert_eq!(vfs.make_all("/tmp/boucle"), looped);
    assert_eq!(vfs.make_all("/tmp/boucle/d"), looped);
}

#[test]
fn quarante_liens_au_plus() {
    let mut vfs = vfs_with(&[("/l/0", "fin")]);
    for i in 1..=41 {
        vfs.link(&format!("{}", i - 1), &format!("/l/{i}")).unwrap();
    }
    vfs.link("/boucle", "/boucle").unwrap();
    assert_eq!(vfs.read("/l/40", &root()), Ok("fin"));
    assert_eq!(vfs.read("/l/41", &root()), Err(VfsError::TooManyLinks));
    assert_eq!(vfs.read("/boucle", &root()), Err(VfsError::TooManyLinks));
}

#[test]
fn creation_refusee_si_le_nom_existe_ou_si_la_cible_est_trop_longue() {
    let mut vfs = vfs_with(&[("/srv/a.txt", "abc")]);
    vfs.link("a.txt", "/srv/lien").unwrap();
    let exists = Err(VfsError::AlreadyExists);
    assert_eq!(vfs.link("x", "/srv/lien"), exists);
    assert_eq!(vfs.link("x", "/srv/a.txt"), exists);
    let too_long = vfs.link(&"x".repeat(4096), "/tmp/long");
    assert_eq!(too_long, Err(VfsError::NameTooLong));
    assert_eq!(vfs.link(&"x".repeat(4095), "/tmp/limite"), Ok(()));
}
