use super::*;

/// Alice, membre du groupe 27.
fn member() -> Credentials {
    Credentials::new("alice", 1001, 1001, vec![1001, 27])
}

fn info(kind: NodeKind, owner: u32, group: u32, mode: u32) -> NodeInfo {
    NodeInfo::new(kind, 9, Permissions::new(owner, group, mode), CREATED_MS, 0)
}

#[test]
fn le_proprietaire_puis_le_groupe_puis_les_autres() {
    let readable = |owner, group, mode| Permissions::new(owner, group, mode).readable_by(&member());
    assert!(readable(1001, 0, 0o600));
    assert!(
        !readable(1001, 1001, 0o060),
        "le groupe du propriétaire ne compte pas"
    );
    assert!(readable(0, 27, 0o640));
    assert!(readable(0, 1001, 0o640));
    assert!(!readable(0, 0, 0o640));
    assert!(readable(0, 0, 0o604));
    assert!(!Permissions::new(0, 27, 0o640).writable_by(&member()));
    assert!(Permissions::new(0, 27, 0o660).writable_by(&member()));
}

#[test]
fn traverser_un_dossier_demande_un_bit_x() {
    let directory = |mode| info(NodeKind::Directory, 0, 0, mode);
    assert!(directory(0o755).executable_by(&member()));
    assert!(!directory(0o750).executable_by(&member()));
}

#[test]
fn root_lit_et_ecrit_tout_mais_n_execute_qu_un_fichier_qui_a_un_bit_x() {
    let closed = Permissions::new(5, 5, 0o000);
    assert!(closed.readable_by(&root()) && closed.writable_by(&root()));
    let file = |mode| info(NodeKind::File, 0, 0, mode);
    assert!(!file(0o644).executable_by(&root()));
    assert!(file(0o744).executable_by(&root()));
    assert!(file(0o001).executable_by(&root()));
    assert!(info(NodeKind::Directory, 5, 5, 0o000).executable_by(&root()));
}

#[test]
fn les_droits_s_ecrivent_comme_dans_ls() {
    let text = |kind, mode| info(kind, 0, 0, mode).mode_text();
    assert_eq!(text(NodeKind::File, 0o644), "-rw-r--r--");
    assert_eq!(text(NodeKind::File, 0o4755), "-rwsr-xr-x");
    assert_eq!(text(NodeKind::File, 0o4644), "-rwSr--r--");
    assert_eq!(text(NodeKind::Directory, 0o2775), "drwxrwsr-x");
    assert_eq!(text(NodeKind::Directory, 0o2765), "drwxrwSr-x");
    assert_eq!(text(NodeKind::Directory, 0o1777), "drwxrwxrwt");
    assert_eq!(text(NodeKind::Directory, 0o1776), "drwxrwxrwT");
    assert_eq!(text(NodeKind::Symlink, 0o777), "lrwxrwxrwx");
    let null = Vfs::new(CREATED_MS).info("/dev/null");
    assert_eq!(null.mode_text(), "crw-rw-rw-");
}
