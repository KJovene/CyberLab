use super::filesystem::{MAX_FILE_SIZE, MAX_NODES, MAX_TOTAL_SIZE};
use super::*;

const HOME: &str = "/home/recrue";
const CREATED_MS: i64 = 1_796_904_000_000;

fn alice() -> Credentials {
    Credentials::new("alice", 1001, 1001, vec![1001])
}

fn bob() -> Credentials {
    Credentials::new("bob", 1002, 1002, vec![1002, 50])
}

fn root() -> Credentials {
    Credentials::root()
}

fn vfs_with(files: &[(&str, &str)]) -> Vfs {
    let mut vfs = Vfs::new(CREATED_MS);
    for (path, content) in files {
        let (directory, _) = path.rsplit_once('/').unwrap();
        vfs.create_directories(directory).unwrap();
        vfs.write(path, content).unwrap();
    }
    vfs
}

/// Un dossier personnel fermé aux autres, avec un fichier secret.
fn vfs_with_private_home() -> Vfs {
    let mut vfs = vfs_with(&[("/srv/a.txt", "abc"), ("/home/alice/secret", "s")]);
    vfs.assign_tree("/home/alice", 1001, 1001).unwrap();
    let private = |mode| Permissions::new(1001, 1001, mode);
    vfs.set_permissions("/home/alice", private(0o700)).unwrap();
    vfs.set_permissions("/home/alice/secret", private(0o600))
        .unwrap();
    vfs
}

mod resolve {
    use super::*;

    #[test]
    fn normalise_les_chemins_relatifs() {
        let path = Vfs::resolve(HOME, "notes/.././/mission.txt", HOME);
        assert_eq!(path, "/home/recrue/mission.txt");
        assert_eq!(Vfs::resolve(HOME, "//etc//hosts", HOME), "/etc/hosts");
    }

    #[test]
    fn ne_remonte_pas_au_dessus_de_la_racine() {
        assert_eq!(Vfs::resolve("/", "..", HOME), "/");
        assert_eq!(Vfs::resolve(HOME, "../../../../etc", HOME), "/etc");
    }

    #[test]
    fn remplace_le_tilde_par_le_dossier_personnel() {
        assert_eq!(Vfs::resolve("/etc", "~", HOME), "/home/recrue");
        assert_eq!(Vfs::resolve("/etc", "~/a", HOME), "/home/recrue/a");
        assert_eq!(Vfs::resolve("/etc", "~a", HOME), "/etc/~a");
    }
}

mod contents {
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
        assert_eq!(vfs.write("/d", "x"), Err(VfsError::IsADirectory));
        assert_eq!(vfs.write("/", "x"), Err(VfsError::IsADirectory));
        assert_eq!(vfs.write("/absent/a", "x"), Err(VfsError::NotFound));
        assert_eq!(vfs.create_directories("/d/f"), Err(VfsError::AlreadyExists));
        assert_eq!(
            vfs.create_directories("/d/f/x"),
            Err(VfsError::NotADirectory)
        );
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
        vfs.write("/tmp/a", "neuf").unwrap();
        assert_eq!(vfs.read("/tmp/a", &root()), Ok("neuf"));
        let info = vfs.stat("/tmp/a", &root()).unwrap();
        assert_eq!(info.permissions(), permissions);
    }

    #[test]
    fn dev_null_se_lit_vide_et_perd_ce_qu_on_y_ecrit() {
        let mut vfs = Vfs::new(CREATED_MS);
        vfs.write("/dev/null", "perdu").unwrap();
        assert_eq!(vfs.read("/dev/null", &bob()), Ok(""));
    }

    #[test]
    fn un_texte_trop_gros_n_est_refuse_qu_a_un_fichier() {
        let mut vfs = vfs_with(&[("/d/f", "x")]);
        let too_big = "x".repeat(MAX_FILE_SIZE as usize + 1);
        assert_eq!(vfs.write("/dev/null", &too_big), Ok(()));
        assert_eq!(vfs.write("/d", &too_big), Err(VfsError::IsADirectory));
        assert_eq!(vfs.write("/d/f", &too_big), Err(VfsError::NoSpaceLeft));
        assert_eq!(vfs.write("/d/neuf", &too_big), Err(VfsError::NoSpaceLeft));
    }

    #[test]
    fn la_place_est_bornee_par_fichier_et_par_machine() {
        let full = "é".repeat(MAX_FILE_SIZE as usize);
        let mut vfs = Vfs::new(CREATED_MS);
        let too_big = format!("{full}x");
        assert_eq!(vfs.write("/tmp/x", &too_big), Err(VfsError::NoSpaceLeft));
        for i in 0..MAX_TOTAL_SIZE / MAX_FILE_SIZE {
            vfs.write(&format!("/tmp/{i}"), &full).unwrap();
        }
        assert_eq!(vfs.write("/tmp/x", "x"), Err(VfsError::NoSpaceLeft));
        // Réécrire un fichier libère d'abord sa place.
        vfs.write("/tmp/0", &full).unwrap();
        vfs.write("/tmp/0", "").unwrap();
        assert_eq!(vfs.write("/tmp/x", "x"), Ok(()));
    }

    #[test]
    fn le_nombre_de_noeuds_est_borne() {
        let mut vfs = Vfs::new(CREATED_MS);
        // `/tmp`, `/dev` et `/dev/null` existent déjà.
        for i in 3..MAX_NODES {
            vfs.write(&format!("/tmp/{i}"), "").unwrap();
        }
        assert_eq!(vfs.write("/tmp/x", ""), Err(VfsError::NoSpaceLeft));
    }

    #[test]
    fn refuse_les_noms_et_les_chemins_trop_longs() {
        let mut vfs = Vfs::new(CREATED_MS);
        let path = |name: &str| format!("/tmp/{name}");
        let long = Err(VfsError::NameTooLong);
        assert_eq!(vfs.write(&path(&"a".repeat(256)), ""), long);
        assert_eq!(vfs.write(&path(&"é".repeat(128)), ""), long);
        assert_eq!(vfs.write(&path(&"a/".repeat(2048)), ""), long);
        assert_eq!(vfs.write(&path(&"a".repeat(255)), ""), Ok(()));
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
}

mod ownership {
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
        vfs.write("/home/alice/depose", "x").unwrap();
        vfs.symlink("/etc", "/home/alice/lien").unwrap();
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

    #[test]
    fn le_proprietaire_puis_le_groupe_puis_les_autres() {
        let member = Credentials::new("alice", 1001, 1001, vec![1001, 27]);
        let readable =
            |owner, group, mode| Permissions::new(owner, group, mode).readable_by(&member);
        assert!(readable(1001, 0, 0o600));
        assert!(
            !readable(1001, 1001, 0o060),
            "le groupe du propriétaire ne compte pas"
        );
        assert!(readable(0, 27, 0o640));
        assert!(readable(0, 1001, 0o640));
        assert!(!readable(0, 0, 0o640));
        assert!(readable(0, 0, 0o604));
        let traversable = |mode, who| Permissions::new(0, 0, mode).traversable_by(who);
        assert!(traversable(0o755, &member));
        assert!(!traversable(0o750, &member));
        assert!(traversable(0o000, &root()));
        assert!(Permissions::new(5, 5, 0o000).readable_by(&root()));
    }
}

mod symbolic_links {
    use super::*;

    #[test]
    fn suivis_en_lecture_en_ecriture_et_au_milieu_d_un_chemin() {
        let mut vfs = vfs_with(&[("/srv/a.txt", "abc"), ("/etc/hosts", "")]);
        vfs.symlink("/srv/a.txt", "/srv/lien").unwrap();
        vfs.symlink("../srv", "/etc/rel").unwrap();
        assert_eq!(vfs.read("/etc/rel/lien", &root()), Ok("abc"));
        let info = vfs.stat("/srv/lien", &root()).unwrap();
        assert_eq!(info.kind(), NodeKind::File);
        let link = vfs.lstat("/srv/lien", &root()).unwrap();
        assert_eq!((link.kind(), link.size()), (NodeKind::Symlink, 10));

        vfs.write("/srv/lien", "neuf").unwrap();
        assert_eq!(vfs.read("/srv/a.txt", &root()), Ok("neuf"));
        vfs.symlink("absent", "/srv/casse").unwrap();
        assert_eq!(vfs.read("/srv/casse", &root()), Err(VfsError::NotFound));
        vfs.write("/etc/rel/casse", "créé par le lien").unwrap();
        assert_eq!(vfs.read("/srv/absent", &root()), Ok("créé par le lien"));
    }

    #[test]
    fn un_lien_vers_la_racine_ou_le_dossier_parent() {
        let mut vfs = vfs_with(&[("/a/b/f", "x")]);
        vfs.symlink("/", "/racine").unwrap();
        vfs.symlink("..", "/a/b/parent").unwrap();
        assert_eq!(vfs.read("/racine/a/b/f", &root()), Ok("x"));
        assert_eq!(vfs.list("/a/b/parent", &root()), Ok(vec!["b"]));
        let listed = vfs.list("/racine", &root());
        assert_eq!(listed, Ok(vec!["a", "dev", "racine", "tmp"]));
    }

    #[test]
    fn creer_des_dossiers_a_travers_un_lien_casse_ou_une_boucle() {
        let mut vfs = Vfs::new(CREATED_MS);
        vfs.symlink("absent", "/tmp/casse").unwrap();
        vfs.symlink("boucle", "/tmp/boucle").unwrap();
        let exists = Err(VfsError::AlreadyExists);
        assert_eq!(vfs.create_directories("/tmp/casse"), exists);
        assert_eq!(vfs.create_directories("/tmp/casse/d"), exists);
        let looped = Err(VfsError::TooManyLinks);
        assert_eq!(vfs.create_directories("/tmp/boucle"), looped);
        assert_eq!(vfs.create_directories("/tmp/boucle/d"), looped);
    }

    #[test]
    fn quarante_liens_au_plus() {
        let mut vfs = vfs_with(&[("/l/0", "fin")]);
        for i in 1..=41 {
            vfs.symlink(&format!("{}", i - 1), &format!("/l/{i}"))
                .unwrap();
        }
        vfs.symlink("/boucle", "/boucle").unwrap();
        assert_eq!(vfs.read("/l/40", &root()), Ok("fin"));
        assert_eq!(vfs.read("/l/41", &root()), Err(VfsError::TooManyLinks));
        assert_eq!(vfs.read("/boucle", &root()), Err(VfsError::TooManyLinks));
    }

    #[test]
    fn creation_refusee_si_le_nom_existe_ou_si_la_cible_est_trop_longue() {
        let mut vfs = vfs_with(&[("/srv/a.txt", "abc")]);
        vfs.symlink("a.txt", "/srv/lien").unwrap();
        let exists = Err(VfsError::AlreadyExists);
        assert_eq!(vfs.symlink("x", "/srv/lien"), exists);
        assert_eq!(vfs.symlink("x", "/srv/a.txt"), exists);
        let too_long = vfs.symlink(&"x".repeat(4096), "/tmp/long");
        assert_eq!(too_long, Err(VfsError::NameTooLong));
        assert_eq!(vfs.symlink(&"x".repeat(4095), "/tmp/limite"), Ok(()));
    }
}
