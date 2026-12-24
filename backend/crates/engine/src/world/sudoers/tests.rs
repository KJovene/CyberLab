mod kept;

use super::parser::{MAX_MESSAGES, MAX_READING};
use super::*;
use crate::clock::SimClock;
use crate::vfs::{Author, Credentials, Vfs};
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

fn read(world: &World, who: &Credentials) -> Rc<Sudoers> {
    read_counting(world, who).0
}

/// Règles, et travail de lecture annoncé.
fn read_counting(world: &World, who: &Credentials) -> (Rc<Sudoers>, u64) {
    let host = world.host(world.attacker());
    let (sudoers, reading) = host.sudoers(who, &host.users());
    (sudoers, reading.work)
}

fn find<'s>(sudoers: &'s Sudoers, argv: &[String], target: &str) -> Option<&'s SudoEntry> {
    let free = &mut |_| Ok::<(), ()>(());
    sudoers.allows(argv, target, free).unwrap()
}

fn sudoers(text: &str, who: &Credentials) -> Rc<Sudoers> {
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

/// Les lignes vides sont sautées, sauf celle qui suit une barre oblique inverse.
#[test]
fn les_lignes_sont_numerotees_et_assemblees_comme_avant() {
    let mut texts = vec![String::new()];
    for length in 0..7 {
        let longest: Vec<String> = texts
            .iter()
            .filter(|t| t.len() == length)
            .cloned()
            .collect();
        let longer = |text: &String| ["a", "\\", "\n"].map(|c| format!("{text}{c}"));
        texts.extend(longest.iter().flat_map(longer));
    }
    for text in &texts {
        let mut expected = Vec::new();
        let mut lines = (1u64..).zip(text.split('\n'));
        while let Some((number, first)) = lines.next() {
            let mut line = first.to_owned();
            while line.ends_with('\\')
                && let Some((_, next)) = lines.next()
            {
                line.pop();
                line = format!("{line} {next}");
            }
            expected.push((number, line));
        }
        expected.retain(|(_, line)| !line.is_empty());
        let lines = super::syntax::logical_lines(text);
        let lines: Vec<(u64, String)> = lines.map(|(n, line)| (n, line.into_owned())).collect();
        assert_eq!(lines, expected, "{text:?}");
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
fn un_fichier_inclus_depuis_la_racine_est_cite_avec_deux_barres() {
    let world = world(
        "@include /x\n",
        &[("/x", "@include y\n"), ("/y", "Z ALL=ALL\n")],
    );
    let sudoers = read(&world, &admin());
    assert_eq!(sudoers.ignored(), ["//y, ligne 1 : alias « Z »"]);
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
        // Le fichier a 1 714 caractères et 101 lignes. À chaque lecture, l'ouvrir et lire son texte valent 1 778 ; ses
        // lignes, 101 fois 8 ; sa règle, 64, et 12 pour chacun de ses 13 caractères.
        let (one_reading, one_parsing) = (1_778, 808 + 64 + 156);
        let readings = MAX_READING / (one_reading + 2);
        let expected = readings * (one_reading + one_parsing);
        assert!(
            work.abs_diff(expected) <= 2 * (one_reading + one_parsing),
            "{work} au lieu de {expected}"
        );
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
        // Les deux règles sont lues, puis comprises : leurs éléments sont copiés un à un.
        assert!(reading >= 13 * (text.len() as u64 - 2));
        let argument = "é".repeat(500);
        // Mille motifs à `*` cherchés dans 1 000 octets, quatre pour une unité ; ceux de recrue ne comptent pas.
        let argv = ["x".to_owned(), argument];
        let mut reading_only = |work| if work < 2_000 { Ok(()) } else { Err(work) };
        let refused = sudoers.allows(&argv, "root", &mut reading_only);
        let work = refused.unwrap_err();
        assert!((250_000..300_000).contains(&work), "{work}");
    }

    /// Un élément de deux caractères est copié à part : sa lecture coûte bien plus que son texte.
    #[test]
    fn chaque_element_d_une_longue_liste_compte_dans_la_lecture() {
        for (before, item, after) in [
            ("", "a,", " b=ALL"),
            ("admin ", "a,", "=ALL"),
            ("admin ALL=(", "a,", "a) /"),
            ("admin ALL=", "/,", "/"),
            ("admin ALL=", "()/,", "/"),
            ("Defaults ", "a,", ""),
            ("a b=", "X:", "!a"),
        ] {
            let work = |count: usize| {
                let text = format!("{before}{}{after}\n", item.repeat(count));
                read_counting(&world(&text, &[]), &admin()).1
            };
            let of_items = work(10_000) - work(0);
            assert!(of_items >= 10_000 * 24, "{before}{item} : {of_items}");
        }
    }

    /// Relire des règles gardées coûte peu, si longues soient-elles, et ne copie rien.
    #[test]
    fn des_regles_inchangees_ne_sont_pas_relues() {
        let text = format!("recrue ALL={}/b\n", "/,".repeat(40_000));
        let world = world(&text, &[]);
        let (first, work) = read_counting(&world, &recrue());
        assert!(work > 900_000, "{work}");
        for _ in 0..3 {
            let (again, work) = read_counting(&world, &recrue());
            assert!(Rc::ptr_eq(&again, &first) && work < 100, "{work}");
        }
        // Une demande déjà faite n'est pas comparée de nouveau.
        let comparing = |argv: &[String]| {
            let mut compared = 0;
            let charge = &mut |work| {
                compared += work;
                Ok::<(), ()>(())
            };
            first.allows(argv, "root", charge).unwrap();
            compared
        };
        let (known, other) = (argv("id -u"), argv("id -g"));
        assert!(comparing(&known) > 40_000 * 8);
        assert!(comparing(&other) > 40_000 * 8);
        assert!(comparing(&known) < 10 && comparing(&other) < 10);
        let listing = |sudoers: &Sudoers| {
            let mut written = 0;
            let charge = |work| {
                written = work;
                Ok::<(), ()>(())
            };
            let length = sudoers.listing(charge).unwrap().len() as u64;
            (written, length)
        };
        let (written, length) = listing(&first);
        assert!(written >= 4 * length);
        assert_eq!(listing(&first), (length / 4, length));
    }

    /// Des règles trop longues sont relues à chaque fois plutôt que d'occuper la mémoire.
    #[test]
    fn seules_huit_lectures_et_256_kio_de_regles_sont_gardes() {
        let who = |uid: u32| Credentials::new(format!("u{uid}"), uid, uid, vec![uid]);
        let is_kept = |world: &World, uid: u32| read_counting(world, &who(uid)).1 < 1_000;
        let small = world(&"a ALL=ALL\n".repeat(100), &[]);
        for uid in 1..=8 {
            assert!(!is_kept(&small, uid));
        }
        assert!((1..=8).all(|uid| is_kept(&small, uid)));
        assert!(!is_kept(&small, 9));
        assert!(!is_kept(&small, 1) && is_kept(&small, 3));

        let long = world(&"a ALL=ALL\n".repeat(10_000), &[]);
        for uid in [1, 2, 3] {
            assert!(!is_kept(&long, uid));
        }
        assert!(is_kept(&long, 2) && is_kept(&long, 3) && !is_kept(&long, 1));

        let include = "@include x\n@include x\n";
        let huge = world(include, &[("/etc/x", &"a ALL=ALL\n".repeat(20_000))]);
        assert!(!is_kept(&huge, 1) && !is_kept(&huge, 1));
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
