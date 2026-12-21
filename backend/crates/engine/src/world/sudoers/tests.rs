use super::*;
use crate::clock::SimClock;
use crate::vfs::{Author, FinalLink, Vfs};
use crate::world::{Account, HostBuilder, World};

/// Machine `web01.test.local` (10.10.0.10) dont `/etc/sudoers` est donné.
fn sudoers(text: &str) -> Sudoers {
    sudoers_with(text, &[])
}

fn sudoers_with(text: &str, files: &[(&str, &str)]) -> Sudoers {
    read(text, files, |_| {})
}

fn read(text: &str, files: &[(&str, &str)], change: impl FnOnce(&mut Vfs)) -> Sudoers {
    let mut machine = HostBuilder::new("10.10.0.10", "web01.test.local", "Linux")
        .file("/etc/sudoers", text)
        .account(Account::new("recrue", "x").with_groups(["sudo"]))
        .account(Account::new("admin", "x"));
    for (path, content) in files {
        machine = machine.file(*path, *content);
    }
    let mut world = World::new(SimClock::new(0), machine, vec![]).unwrap();
    let id = world.attacker();
    change(world.host_mut(id).files_mut());
    Sudoers::read(world.host(id))
}

fn recrue() -> Credentials {
    Credentials::new("recrue", 1000, 1000, vec![1000, 27])
}

fn admin() -> Credentials {
    Credentials::new("admin", 1001, 1001, vec![1001])
}

fn argv(line: &str) -> Vec<String> {
    line.split(' ').map(str::to_owned).collect()
}

fn allows(sudoers: &Sudoers, who: &Credentials, line: &str, target: &str) -> bool {
    sudoers.allows(who, &argv(line), target).is_some()
}

/// Entrées qui s'appliquent à `who`, écrites comme par `sudo -l`.
fn listed(sudoers: &Sudoers, who: &Credentials) -> Vec<String> {
    let entries = sudoers.rules_for(who).flat_map(SudoRule::entries);
    let text = |entry: &SudoEntry| {
        let tag = if entry.is_passwordless() {
            " NOPASSWD:"
        } else {
            ""
        };
        let mark = if entry.is_negated() { "!" } else { "" };
        format!("{}{tag} {mark}{}", entry.run_as_text(), entry.command())
    };
    entries.map(text).collect()
}

const SAMPLE: &str = "# commentaire
Defaults\tenv_reset
Defaults\tsecure_path=\"/usr/sbin:/usr/bin\"
root\tALL=(ALL:ALL) ALL
%sudo\tALL=(ALL:ALL) ALL # tout
admin ALL=(root) NOPASSWD: /usr/bin/tar, /bin/cat /var/log/*
admin ALL = /usr/bin/id, NOPASSWD: /usr/bin/whoami, (lea, max : web) SETENV: PASSWD: /bin/ls
@includedir /etc/sudoers.d
";

#[test]
fn lit_les_options_et_les_regles() {
    let sudoers = sudoers(SAMPLE);
    let options = ["env_reset", "secure_path=/usr/sbin\\:/usr/bin"];
    assert_eq!(sudoers.defaults(), options);
    assert_eq!(listed(&sudoers, &recrue()), ["(ALL : ALL) ALL"]);
    assert_eq!(listed(&sudoers, &Credentials::root()), ["(ALL : ALL) ALL"]);
    assert_eq!(
        listed(&sudoers, &admin()),
        [
            "(root) NOPASSWD: /usr/bin/tar",
            "(root) NOPASSWD: /bin/cat /var/log/*",
            "(root) /usr/bin/id",
            "(root) NOPASSWD: /usr/bin/whoami",
            "(lea, max : web) /bin/ls",
        ]
    );
    assert!(sudoers.ignored().is_empty() && sudoers.blockers_for(&admin()).is_empty());
}

#[test]
fn autorise_selon_le_programme_ses_arguments_et_la_cible() {
    let sudoers = sudoers(SAMPLE);
    let admin = |line, target| allows(&sudoers, &admin(), line, target);
    assert!(admin("cat /var/log/syslog", "root"));
    assert!(!admin("cat /etc/shadow", "root"));
    assert!(!admin("cat", "root"));
    assert!(!admin("cat /var/log/syslog", "lea"));
    assert!(admin("tar -czf x", "root"));
    assert!(admin("ls", "max") && !admin("ls", "root"));
    assert!(allows(&sudoers, &recrue(), "nimporte quoi", "admin"));
    let nobody = Credentials::new("nobody", 65534, 65534, vec![]);
    assert!(!allows(&sudoers, &nobody, "id", "root"));
    assert_eq!(sudoers.allows(&recrue(), &[], "root"), None);
}

#[test]
fn la_derniere_entree_qui_correspond_l_emporte() {
    let sudoers = sudoers(
        "admin ALL=(root) NOPASSWD: /usr/bin/cat, !/usr/bin/cat /etc/shadow\n\
         admin ALL=(root) PASSWD: /usr/bin/cat /etc/hosts\n",
    );
    let allowed = |line| {
        let entry = sudoers.allows(&admin(), &argv(line), "root");
        entry.map(SudoEntry::is_passwordless)
    };
    assert_eq!(allowed("cat /etc/passwd"), Some(true));
    assert_eq!(allowed("cat /etc/shadow"), None);
    assert_eq!(allowed("cat /etc/hosts"), Some(false));
}

#[test]
fn les_motifs_d_arguments() {
    let allowed = |arguments: &str, line| {
        let rule = format!("admin ALL=/usr/sbin/x {arguments}\n");
        allows(&sudoers(&rule), &admin(), line, "root")
    };
    assert!(allowed("\"\"", "x") && !allowed("\"\"", "x a"));
    assert!(allowed("a*é*", "x abcéd") && !allowed("a*é*", "x abcd"));
    assert!(allowed("*b", "x abab") && !allowed("*b", "x aba"));
    assert!(allowed("a  b", "x a b"));
    assert!(allowed("*", "x") && !allowed("a", "x"));
    assert!(!allowed("a?", "x ab"), "seule l'étoile est un motif");
}

#[test]
fn une_regle_peut_nommer_la_machine() {
    let applies = |machine: &str| {
        let sudoers = sudoers(&format!("admin {machine}=ALL\n"));
        sudoers.rules_for(&admin()).count() == 1
    };
    for name in ["ALL", "web01", "web01.test.local", "10.10.0.10", "a,web01"] {
        assert!(applies(name), "{name}");
    }
    assert!(!applies("web02") && !applies("test"));
}

#[test]
fn une_ligne_continue_apres_une_barre_oblique_inverse() {
    let sudoers = sudoers("recrue , admin \\\n ALL = \\\n (root) /usr/bin/id\nX ALL=ALL\n\\");
    assert_eq!(listed(&sudoers, &admin()), ["(root) /usr/bin/id"]);
    assert_eq!(sudoers.ignored(), ["/etc/sudoers, ligne 4 : alias « X »"]);
    let last = "/etc/sudoers, ligne 5 : syntaxe non reconnue";
    assert_eq!(sudoers.blockers_for(&admin()), [last]);
}

#[test]
fn les_options_sont_montrees_comme_par_sudo() {
    let text = "Defaults a = \"b:c\", !d, e+=f, g -= \"h, i\", j k=l, =m, n=\"\n";
    let options = ["a=b\\:c", "!d", "e+=f", "g-=h, i", "j k=l", "=m", "n=\""];
    assert_eq!(sudoers(text).defaults(), options);
}

#[test]
fn les_fichiers_inclus_sauf_les_noms_a_point_ou_a_tilde() {
    let sudoers = sudoers_with(
        "#includedir /etc/sudoers.d\n@include plus/regles\n@include absent\n",
        &[
            ("/etc/sudoers.d/b", "admin ALL=/usr/bin/b\n"),
            ("/etc/sudoers.d/a", "admin ALL=/usr/bin/a\nY ALL=ALL\n"),
            ("/etc/sudoers.d/c.old", "admin ALL=ALL\n"),
            ("/etc/sudoers.d/c~", "admin ALL=ALL\n"),
            ("/etc/plus/regles", "@include suite\n"),
            ("/etc/plus/suite", "admin ALL=/usr/bin/c\n"),
        ],
    );
    let rules = [
        "(root) /usr/bin/a",
        "(root) /usr/bin/b",
        "(root) /usr/bin/c",
    ];
    assert_eq!(listed(&sudoers, &admin()), rules);
    let ignored = ["/etc/sudoers.d/a, ligne 2 : alias « Y »"];
    assert_eq!(sudoers.ignored(), ignored);
}

#[test]
fn un_fichier_qui_s_inclut_lui_meme_est_lu_neuf_fois() {
    let sudoers = sudoers("admin ALL=/usr/bin/id\nX ALL=ALL\n@include sudoers\n");
    assert_eq!(listed(&sudoers, &admin()).len(), 9);
    assert_eq!(sudoers.ignored().len(), 1, "un message n'est pas répété");
    assert!(sudoers.blockers_for(&admin()).is_empty());
}

#[test]
fn des_inclusions_demesurees_s_arretent_et_refusent_sudo() {
    let text = format!("admin ALL=ALL\n{}", "@include sudoers\n".repeat(100));
    let sudoers = sudoers(&text);
    let blockers = sudoers.blockers_for(&admin());
    assert!(!blockers.is_empty() && blockers.len() <= 100);
    assert!(blockers[0].ends_with(" : trop de fichiers inclus"));
}

#[test]
fn une_regle_ecartee_qui_n_accorde_que_all_est_seulement_annoncee() {
    let sudoers = sudoers(
        "ADMINS ALL=(ALL) ALL\nADMINS ALL=(ALL:ALL) NOPASSWD: ALL\nDefaults:recrue !lecture\n\
         recrue ALL=(ALL) NOPASSWD: su\nadmin ALL=(DBA) ALL\nadmin a=ALL : b=ALL\n",
    );
    assert!(sudoers.blockers_for(&recrue()).is_empty());
    assert_eq!(
        sudoers.ignored(),
        [
            "/etc/sudoers, ligne 1 : alias « ADMINS »",
            "/etc/sudoers, ligne 2 : alias « ADMINS »",
            "/etc/sudoers, ligne 3 : « Defaults:recrue » non simulé",
            "/etc/sudoers, ligne 4 : commande « su » (alias ou chemin relatif)",
            "/etc/sudoers, ligne 5 : alias « DBA »",
            "/etc/sudoers, ligne 6 : plusieurs hôtes dans une même règle",
        ]
    );
}

#[test]
fn une_restriction_ecartee_refuse_sudo_a_ceux_qu_elle_visait() {
    let reason = |line: &str, who: &Credentials| {
        let sudoers = sudoers(&format!("{line}\n"));
        let blockers = sudoers.blockers_for(who);
        blockers.first().map(|message| {
            let (place, reason) = message.split_once(" : ").unwrap();
            assert_eq!(place, "/etc/sudoers, ligne 1");
            reason.to_owned()
        })
    };
    let both = |line: &str| (reason(line, &recrue()), reason(line, &admin()));
    let all = |text: &str| (Some(text.to_owned()), Some(text.to_owned()));
    let only_recrue = |text: &str| (Some(text.to_owned()), None);

    assert_eq!(
        both("recrue ALL=(ALL) NOPASSWD: !su"),
        only_recrue("commande « !su » (alias ou chemin relatif)")
    );
    assert_eq!(
        both("%sudo ALL=(ALL) ALL, !SHELLS"),
        only_recrue("commande « !SHELLS » (alias ou chemin relatif)")
    );
    assert_eq!(
        both("#1000 ALL=(ALL) NOPASSWD: ALL, !/usr/bin/su"),
        only_recrue("nom « #1000 »")
    );
    assert_eq!(both("ADMINS ALL=(ALL) SHELLS"), all("alias « ADMINS »"));
    assert_eq!(both("!lea ALL=(ALL) !/bin/su"), all("négation « !lea »"));
    assert_eq!(both("recrue ALL=(ALL ALL"), (None, None));
    assert_eq!(
        both("recrue ALL=(root !/bin/su"),
        only_recrue("parenthèse non fermée")
    );
    assert_eq!(both("n'importe quoi"), all("syntaxe non reconnue"));
    assert_eq!(both("Defaults"), all("syntaxe non reconnue"));
    assert_eq!(both("Cmnd_Alias SHELLS = /bin/bash"), (None, None));
}

#[test]
fn sans_fichier_il_n_y_a_aucune_regle() {
    let sudoers = read("recrue ALL=ALL\n", &[], |files| {
        files.remove("/etc/sudoers", &Author::world(0)).unwrap();
    });
    assert_eq!(sudoers.rules_for(&recrue()).count(), 0);
    let moved = read("recrue ALL=ALL\n", &[], |files| {
        let world = Author::world(0);
        files.rename("/etc/sudoers", "/etc/regles", &world).unwrap();
        files.symlink("regles", "/etc/sudoers", &world).unwrap();
        files
            .set_owner("/etc/sudoers", Some(1000), None, FinalLink::Keep, &world)
            .unwrap();
    });
    assert_eq!(moved.rules_for(&recrue()).count(), 1, "un lien est suivi");
}
