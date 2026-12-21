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

#[test]
fn un_dossier_personnel_vide_ou_relatif_part_du_dossier_courant() {
    assert_eq!(Vfs::resolve("/etc", "~", ""), "/etc");
    assert_eq!(Vfs::resolve("/etc", "~/a", ""), "/a");
    assert_eq!(Vfs::resolve("/etc", "~/a", "b"), "/etc/b/a");
}
