use super::parser::{MAX_MESSAGES, MAX_READING};
use super::*;
use crate::clock::SimClock;
use crate::vfs::{Author, Vfs};
use crate::world::{Account, HostBuilder, World};

/// Machine `web01.test.local` (10.10.0.10) dont `/etc/sudoers` est donné.
fn world(text: &str, files: &[(&str, &str)]) -> World {
    let mut machine = HostBuilder::new("10.10.0.10", "web01.test.local", "Linux")
        .file("/etc/sudoers", text)
        .account(Account::new("recrue", "x").with_groups(["sudo"]))
        .account(Account::new("admin", "x"));
    for (path, content) in files {
        machine = machine.file(*path, *content);
    }
    World::new(SimClock::new(0), machine, vec![]).unwrap()
}

fn read(world: &World, who: &Credentials) -> Sudoers {
    read_counting(world, who).0
}

/// Règles, et travail de lecture annoncé.
fn read_counting(world: &World, who: &Credentials) -> (Sudoers, u64) {
    let mut work = 0;
    let sudoers = Sudoers::read(world.host(world.attacker()), who, &mut |done| work += done);
    (sudoers, work)
}

fn find<'s>(sudoers: &'s Sudoers, argv: &[String], target: &str) -> Option<&'s SudoEntry> {
    let free = &mut |_| Ok::<(), ()>(());
    sudoers.allows(argv, target, free).unwrap()
}

fn sudoers(text: &str, who: &Credentials) -> Sudoers {
    read(&world(text, &[]), who)
}

fn change_files(world: &mut World, change: impl FnOnce(&mut Vfs, &Author<'_>)) {
    let id = world.attacker();
    change(world.host_mut(id).files_mut(), &Author::world(0));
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

fn allows(sudoers: &Sudoers, line: &str, target: &str) -> bool {
    find(sudoers, &argv(line), target).is_some()
}

/// Entrées qui s'appliquent, écrites comme par `sudo -l`.
fn listed(sudoers: &Sudoers) -> Vec<String> {
    let mut listed = Vec::new();
    for grant in sudoers.rules().iter().flat_map(SudoRule::grants) {
        for entry in grant.entries() {
            let tag = if entry.is_passwordless() {
                " NOPASSWD:"
            } else {
                ""
            };
            let mark = if entry.is_negated() { "!" } else { "" };
            let command = entry.command();
            listed.push(format!("{}{tag} {mark}{command}", grant.run_as_text()));
        }
    }
    listed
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
fn lit_les_options_et_les_regles_de_chacun() {
    let sudoers_of_admin = sudoers(SAMPLE, &admin());
    let options = ["env_reset", "secure_path=/usr/sbin\\:/usr/bin"];
    assert_eq!(sudoers_of_admin.defaults(), options);
    for who in [recrue(), Credentials::root()] {
        assert_eq!(listed(&sudoers(SAMPLE, &who)), ["(ALL : ALL) ALL"]);
    }
    assert_eq!(
        listed(&sudoers_of_admin),
        [
            "(root) NOPASSWD: /usr/bin/tar",
            "(root) NOPASSWD: /bin/cat /var/log/*",
            "(root) /usr/bin/id",
            "(root) NOPASSWD: /usr/bin/whoami",
            "(lea, max : web) /bin/ls",
        ]
    );
    assert!(sudoers_of_admin.ignored().is_empty() && sudoers_of_admin.blockers().is_empty());
}

#[test]
fn autorise_selon_le_programme_ses_arguments_et_la_cible() {
    let sudoers_of_admin = sudoers(SAMPLE, &admin());
    let admin = |line, target| allows(&sudoers_of_admin, line, target);
    assert!(admin("cat /var/log/syslog", "root"));
    assert!(!admin("cat /etc/shadow", "root"));
    assert!(!admin("cat", "root"));
    assert!(!admin("cat /var/log/syslog", "lea"));
    assert!(admin("tar -czf x", "root"));
    assert!(admin("ls", "max") && !admin("ls", "root"));
    let recrue = sudoers(SAMPLE, &recrue());
    assert!(allows(&recrue, "nimporte quoi", "admin"));
    assert_eq!(find(&recrue, &[], "root"), None);
    let nobody = Credentials::new("nobody", 65534, 65534, vec![]);
    assert!(!allows(&sudoers(SAMPLE, &nobody), "id", "root"));
}

#[test]
fn la_derniere_entree_qui_correspond_l_emporte() {
    let sudoers = sudoers(
        "admin ALL=(root) NOPASSWD: /usr/bin/cat, !/usr/bin/cat /etc/shadow\n\
         admin ALL=(root) PASSWD: /usr/bin/cat /etc/hosts\n",
        &admin(),
    );
    let allowed = |line| {
        let entry = find(&sudoers, &argv(line), "root");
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
        allows(&sudoers(&rule, &admin()), line, "root")
    };
    assert!(allowed("\"\"", "x") && !allowed("\"\"", "x a"));
    assert!(allowed("a*é*", "x abcéd") && !allowed("a*é*", "x abcd"));
    assert!(allowed("a  b", "x a b"));
    assert!(allowed("*", "x") && !allowed("a", "x"));
    assert!(!allowed("a?", "x ab") && !allowed("[ab]", "x a"));
    assert!(allowed("\\*", "x \\a"), "seule l'étoile est un motif");
}

#[test]
fn une_regle_peut_nommer_la_machine() {
    let applies = |machine: &str| {
        let sudoers = sudoers(&format!("admin {machine}=ALL\n"), &admin());
        sudoers.rules().len() == 1
    };
    for name in ["ALL", "web01", "web01.test.local", "10.10.0.10", "a,web01"] {
        assert!(applies(name), "{name}");
    }
    assert!(!applies("web02") && !applies("test"));
}

#[test]
fn une_regle_designe_par_nom_par_groupe_ou_par_numero() {
    let groups = "doublon:x:1:\ndoublon:x:1001:\nprojet:x:50:admin\n%admin:x:7:\n";
    let applies = |who: &str| {
        let world = world(&format!("{who} ALL=ALL\n"), &[("/etc/group", groups)]);
        let users = world.host(world.attacker()).users();
        let admin = users.credentials_of("admin").unwrap();
        read(&world, &admin).rules().len() == 1
    };
    for who in ["admin", "%projet", "ALL", "lea,%projet"] {
        assert!(applies(who), "{who}");
    }
    // Du groupe « doublon », seule la première ligne compte.
    for who in ["%doublon", "%admin", "projet", "Admin", "%absent"] {
        assert!(!applies(who), "{who}");
    }
}

#[test]
fn une_ligne_continue_apres_une_barre_oblique_inverse() {
    let text = "recrue , admin \\\n ALL = \\\n (root) /usr/bin/id\nX ALL=ALL\n\\";
    let sudoers = sudoers(text, &admin());
    assert_eq!(listed(&sudoers), ["(root) /usr/bin/id"]);
    assert_eq!(sudoers.ignored(), ["/etc/sudoers, ligne 4 : alias « X »"]);
    let last = "/etc/sudoers, ligne 5 : syntaxe non reconnue";
    assert_eq!(sudoers.blockers(), [last]);
}

#[test]
fn les_options_sont_montrees_comme_par_sudo() {
    let text = "Defaults a = \"b:c\", !d, e+=f, g -= \"h, i\", j k=l, =m, n=\"\n";
    let options = ["a=b\\:c", "!d", "e+=f", "g-=h, i", "j k=l", "=m", "n=\""];
    assert_eq!(sudoers(text, &admin()).defaults(), options);
}

#[test]
fn les_fichiers_inclus_sauf_les_noms_a_point_ou_a_tilde() {
    let world = world(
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
    let sudoers = read(&world, &admin());
    let rules = [
        "(root) /usr/bin/a",
        "(root) /usr/bin/b",
        "(root) /usr/bin/c",
    ];
    assert_eq!(listed(&sudoers), rules);
    let ignored = ["/etc/sudoers.d/a, ligne 2 : alias « Y »"];
    assert_eq!(sudoers.ignored(), ignored);
}

#[test]
fn un_fichier_qui_s_inclut_lui_meme_est_lu_neuf_fois() {
    let text = "admin ALL=/usr/bin/id\nX ALL=ALL\n@include sudoers\n";
    let sudoers = sudoers(text, &admin());
    assert_eq!(listed(&sudoers).len(), 9);
    assert_eq!(sudoers.ignored().len(), 1, "un message n'est pas répété");
    assert!(sudoers.blockers().is_empty());
}

mod limits {
    use super::*;

    #[test]
    fn des_inclusions_demesurees_s_arretent_et_refusent_sudo() {
        let text = format!("admin ALL=ALL\n{}", "@include sudoers\n".repeat(100));
        let (sudoers, work) = read_counting(&world(&text, &[]), &admin());
        let blockers = sudoers.blockers();
        assert_eq!(blockers.len(), 1);
        assert!(blockers[0].ends_with(" : trop de fichiers inclus"));
        let one_file = text.len() as u64 + 100;
        let groups = 14 * 4;
        // Presque toutes les lignes sont des inclusions de 16 caractères : 1 de plus par caractère, 3 pour la règle.
        let parsing = 3 * (MAX_READING + one_file);
        assert!(work > MAX_READING * 9 / 10, "{work}");
        assert!(work <= MAX_READING + parsing + groups + one_file);
    }

    /// Chaque inclusion passe par quarante liens, dont chacun repart de la racine par un long chemin.
    #[test]
    fn le_chemin_des_fichiers_inclus_compte_dans_la_lecture() {
        for target in ["f", "absent"] {
            for directive in ["@include /l39", "@includedir /l39"] {
                let text = format!("{directive}\n").repeat(5_000);
                let mut world = world(&text, &[("/a/x", ""), ("/f", "")]);
                change_files(&mut world, |files, author| {
                    files.symlink(target, "/l0", author).unwrap();
                    for i in 1..40 {
                        let previous = format!("{}/l{}", "/a/..".repeat(400), i - 1);
                        files.symlink(&previous, &format!("/l{i}"), author).unwrap();
                    }
                });
                let files = world.host(world.attacker()).files();
                let before = files.steps();
                let (sudoers, work) = read_counting(&world, &admin());
                let steps = files.steps() - before;
                assert!(steps > MAX_READING / 2, "chemin trop court : {steps}");
                assert!(steps <= MAX_READING + 40 * 801, "{steps}");
                // Le disque a déjà compté ces pas : ils ne sont pas annoncés deux fois.
                assert!(work < steps / 4, "{work}");
                assert!(sudoers.blockers()[0].ends_with(" : trop de fichiers inclus"));
            }
        }
    }

    #[test]
    fn des_regles_ecartees_sans_nombre_refusent_sudo_a_tous() {
        for line in ["a", "X ALL=ALL", "admin ALL=!x"] {
            let sudoers = sudoers(&format!("{line}\n").repeat(18_000), &admin());
            let blockers = sudoers.blockers();
            let last = blockers.last().unwrap();
            assert_eq!(
                last,
                "/etc/sudoers, ligne 101 : trop de règles non simulées"
            );
            assert!(blockers.len() + sudoers.ignored().len() <= MAX_MESSAGES + 2);
        }
    }

    /// Une règle qui ne concerne pas l'utilisateur ne prend aucune place.
    #[test]
    fn les_regles_des_autres_ne_sont_pas_gardees() {
        let text = "recrue ALL=!x\nrecrue ALL=/\n".repeat(9_000);
        let sudoers = sudoers(&text, &admin());
        assert!(sudoers.rules().is_empty() && sudoers.blockers().is_empty());
    }

    #[test]
    fn cent_regles_ecartees_sont_encore_annoncees() {
        let sudoers = sudoers(&"X ALL=ALL\n".repeat(MAX_MESSAGES), &admin());
        assert_eq!(sudoers.ignored().len(), MAX_MESSAGES);
        assert!(sudoers.blockers().is_empty());
    }

    #[test]
    fn le_travail_annonce_couvre_les_textes_lus_et_compares() {
        let commands = "/usr/bin/x *a*b*, ".repeat(1_000);
        let text = format!("admin ALL=(root, lea) {commands}ALL\nrecrue ALL={commands}ALL\n");
        let (sudoers, reading) = read_counting(&world(&text, &[]), &admin());
        // Les deux règles sont lues, puis comprises.
        assert!(reading >= 2 * (text.len() as u64 - 2));
        let argument = "é".repeat(500);
        // Mille commandes comparées à 1 000 octets chacune ; celles de recrue ne comptent pas.
        let argv = ["x".to_owned(), argument];
        let refused = sudoers.allows(&argv, "root", &mut |work| Err(work));
        let work = refused.unwrap_err();
        assert!((1_000_000..1_100_000).contains(&work), "{work}");
    }

    #[test]
    fn chaque_groupe_de_la_machine_compte_dans_la_lecture() {
        let groups = "g:x:1:\n".repeat(1_000);
        let world = world("", &[("/etc/group", &groups)]);
        assert!(read_counting(&world, &admin()).1 >= 1_000 * 4);
    }
}

#[test]
fn une_regle_ecartee_qui_n_accorde_que_all_est_seulement_annoncee() {
    let sudoers = sudoers(
        "ADMINS ALL=(ALL) ALL\nADMINS ALL=(ALL:ALL) NOPASSWD: ALL\nDefaults:recrue !lecture\n\
         recrue ALL=(ALL) NOPASSWD: su\nadmin ALL=(DBA) ALL\nadmin a=ALL : b=ALL\n",
        &recrue(),
    );
    assert!(sudoers.blockers().is_empty());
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
        let blockers = sudoers(&format!("{line}\n"), who).blockers();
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
fn sans_fichier_il_n_y_a_aucune_regle_mais_un_lien_est_suivi() {
    let mut world = world("recrue ALL=ALL\n", &[]);
    change_files(&mut world, |files, author| {
        files.rename("/etc/sudoers", "/etc/regles", author).unwrap();
    });
    assert!(read(&world, &recrue()).rules().is_empty());
    change_files(&mut world, |files, author| {
        files.symlink("regles", "/etc/sudoers", author).unwrap();
    });
    assert_eq!(read(&world, &recrue()).rules().len(), 1);
}
