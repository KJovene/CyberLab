use crate::vfs::{Author, DIRECTORY_MODE, FILE_MODE, Vfs, WriteMode};
use crate::world::processes::cron::{CrontabReader, runs};

const TEXT: &str = "sync.sh";

#[test]
fn seule_une_tache_lance_quelque_chose() {
    for crontab in [
        "* * * * * /usr/local/bin/sync.sh\n",
        "@hourly /usr/local/bin/sync.sh",
        "# sync.sh\n\n  */5\t*  * * *  sync.sh -v  \r\n",
        "* * * * * A=1 sync.sh",
    ] {
        assert!(runs(crontab, TEXT, None), "{crontab:?}");
    }
    for crontab in [
        "",
        "SHELL=/bin/bash\nX=sync.sh\n",
        "_x9 \t= sync.sh",
        "# * * * * * sync.sh",
        "@reboot /usr/local/bin/sync.sh",
        "sync.sh * * * * /bin/true",
        "* * * * sync.sh",
    ] {
        assert!(!runs(crontab, TEXT, None), "{crontab:?}");
    }
}

#[test]
fn une_crontab_du_systeme_nomme_l_utilisateur_de_chaque_tache() {
    let runs_for_admin = |crontab, text| runs(crontab, text, Some("admin"));
    assert!(runs_for_admin(
        "* * * * * admin /usr/local/bin/sync.sh\n",
        TEXT
    ));
    assert!(runs_for_admin("@daily admin sync.sh", TEXT));
    assert!(!runs_for_admin(
        "* * * * * root /usr/local/bin/sync.sh\n",
        TEXT
    ));
    assert!(!runs_for_admin(
        "@reboot admin /usr/local/bin/sync.sh\n",
        TEXT
    ));
    // Le texte doit être dans la commande.
    assert!(!runs_for_admin("* * * * * admin /bin/true\n", "admin"));
}

#[test]
fn le_texte_cherche_est_celui_du_fichier() {
    // Les blancs de la commande sont réduits à un seul, mais le texte doit aussi être tel quel dans la ligne.
    assert!(runs("* * * * * a b", "a b", None));
    assert!(!runs("* * * * * a  b", "a b", None));
    assert!(!runs("* * * * * a  b", "a  b", None));
    assert!(!runs("* * * * * a", "", None));
}

#[test]
fn chaque_crontab_est_comptee_par_chemin_mais_parcourue_une_fois_par_examen() {
    let world = Author::world(0);
    let mut files = Vfs::new(0);
    files
        .create_directories("/etc/cron.d", DIRECTORY_MODE, DIRECTORY_MODE, &world)
        .unwrap();
    let crontab = "* * * * * root /bin/true\n".repeat(100);
    let characters = crontab.chars().count() as u64;
    files
        .write(
            "/etc/cron.d/vraie",
            &crontab,
            WriteMode::Replace,
            FILE_MODE,
            &world,
        )
        .unwrap();
    files
        .symlink("/etc/cron.d/vraie", "/etc/crontab", &world)
        .unwrap();
    for index in 0..300 {
        let link = format!("/etc/cron.d/lien{index}");
        files.symlink("vraie", &link, &world).unwrap();
    }
    let mut charged = Vec::new();
    let mut charge = |characters| charged.push(characters);
    let mut reader = CrontabReader::new(&files, &mut charge);
    for (text, user) in [
        ("sync.sh", "admin"),
        ("sync.sh", "admin"),
        ("x", "admin"),
        (TEXT, "deploy"),
    ] {
        assert!(!reader.launches(text, user));
    }
    // Un seul contenu, compté une fois, puis examiné pour chaque texte et chaque utilisateur.
    assert_eq!(reader.scanned_characters(), characters * 4);
    drop(reader);
    // Comme la référence : chaque chemin lu est compté, une fois par examen.
    assert_eq!(charged, vec![characters; 302]);
}
