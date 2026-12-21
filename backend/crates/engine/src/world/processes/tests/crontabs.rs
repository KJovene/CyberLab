use crate::world::processes::cron::runs;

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
