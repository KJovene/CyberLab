//! Les comptes et les règles gardés sont toujours ceux qu'une nouvelle lecture donnerait, et comptent les mêmes chemins.

use super::super::parser::{Parsed, Parser};
use super::*;
use crate::vfs::{FinalLink, VfsError, WriteMode};
use crate::world::{Host, UserDatabase};

/// Comptes et règles de `who`, écrits en entier, et composants de chemin parcourus pour les lire.
type Reading = (String, u64);

fn kept(host: &Host, who: &Credentials) -> Reading {
    let start = host.files().steps();
    let users = host.users();
    let (sudoers, reading) = host.sudoers(who, &users);
    let steps = host.files().steps() - start + reading.repeated_steps;
    (format!("{users:?}{sudoers:?}"), steps)
}

/// La même lecture, sans rien garder.
fn anew(host: &Host, who: &Credentials) -> Reading {
    let start = host.files().steps();
    let users = UserDatabase::read_from(host.files());
    let subject = Subject::new(who, &users, host);
    let Parsed {
        sudoers,
        repeated_steps,
        ..
    } = Parser::new(host.files(), &subject).parse(SUDOERS_PATH);
    let steps = host.files().steps() - start + repeated_steps;
    (format!("{users:?}{sudoers:?}"), steps)
}

fn base() -> World {
    world(
        "%equipe ALL=/usr/bin/a\n@include /etc/plus\n@includedir /etc/regles.d\n",
        &[
            ("/etc/plus", "recrue ALL=/usr/bin/b\n"),
            ("/etc/regles.d/un", "%sudo ALL=/usr/bin/c\n"),
            ("/tmp/autre", "recrue ALL=/usr/bin/d\n"),
        ],
    )
}

/// Tout ce qui change un fichier ou un dossier lu change la réponse suivante.
#[test]
fn chaque_changement_est_vu_aussitot() {
    type Change = fn(&mut Vfs, &Author<'_>) -> Result<(), VfsError>;
    let changes: [(&str, Change, &[&str]); 16] = [
        ("rien", |_, _| Ok(()), &["b", "c"]),
        (
            "ajout à sudoers",
            |files, by| write(files, by, SUDOERS_PATH, "recrue ALL=/usr/bin/e\n", true),
            &["b", "c", "e"],
        ),
        (
            "sudoers réécrit",
            |files, by| write(files, by, SUDOERS_PATH, "recrue ALL=/usr/bin/e\n", false),
            &["e"],
        ),
        (
            "ajout au fichier inclus",
            |files, by| write(files, by, "/etc/plus", "recrue ALL=/usr/bin/e\n", true),
            &["b", "e", "c"],
        ),
        (
            "fichier inclus réécrit, de la même longueur",
            |files, by| write(files, by, "/etc/plus", "recrue ALL=/usr/bin/e\n", false),
            &["e", "c"],
        ),
        (
            "fichier ajouté au dossier",
            |files, by| {
                write(
                    files,
                    by,
                    "/etc/regles.d/deux",
                    "recrue ALL=/bin/e\n",
                    false,
                )
            },
            &["b", "/bin/e", "c"],
        ),
        (
            "nom ignoré ajouté au dossier",
            |files, by| write(files, by, "/etc/regles.d/a.b", "recrue ALL=/bin/e\n", false),
            &["b", "c"],
        ),
        (
            "fichier inclus supprimé",
            |files, by| files.remove("/etc/plus", by),
            &["c"],
        ),
        (
            "fichier du dossier supprimé",
            |files, by| files.remove("/etc/regles.d/un", by),
            &["b"],
        ),
        (
            "dossier renommé",
            |files, by| files.rename("/etc/regles.d", "/etc/regles", by),
            &["b"],
        ),
        (
            "autre fichier à la place du fichier inclus",
            |files, by| files.rename("/tmp/autre", "/etc/plus", by),
            &["d", "c"],
        ),
        (
            "lien à la place du fichier inclus",
            |files, by| {
                files.remove("/etc/plus", by)?;
                files.symlink("/tmp/autre", "/etc/plus", by)
            },
            &["d", "c"],
        ),
        (
            "nouveau groupe",
            |files, by| write(files, by, "/etc/group", "equipe:x:1000:\n", true),
            &["a", "b", "c"],
        ),
        (
            "groupes réécrits",
            |files, by| write(files, by, "/etc/group", "equipe:x:1000:\n", false),
            &["a", "b"],
        ),
        (
            "droits",
            |files, by| files.set_mode(SUDOERS_PATH, 0, by),
            &["b", "c"],
        ),
        (
            "propriétaire",
            |files, by| files.set_owner("/etc/plus", Some(1000), None, FinalLink::Follow, by),
            &["b", "c"],
        ),
    ];
    for (name, change, commands) in changes {
        let mut world = base();
        let before = listed(&read(&world, &recrue()));
        assert_eq!(before, ["(root) /usr/bin/b", "(root) /usr/bin/c"]);
        change_files(&mut world, |files, author| change(files, author).unwrap());
        let expected = commands.iter().map(|command| {
            let directory = if command.starts_with('/') {
                ""
            } else {
                "/usr/bin/"
            };
            format!("(root) {directory}{command}")
        });
        let expected: Vec<String> = expected.collect();
        assert_eq!(listed(&read(&world, &recrue())), expected, "{name}");
        let host = world.host(world.attacker());
        assert_eq!(kept(host, &recrue()), anew(host, &recrue()), "{name}");
    }
}

fn write(
    files: &mut Vfs,
    author: &Author<'_>,
    path: &str,
    text: &str,
    appends: bool,
) -> Result<(), VfsError> {
    let mode = if appends {
        WriteMode::Append
    } else {
        WriteMode::Replace
    };
    files.write(path, text, mode, 0o644, author)
}

/// Suite de nombres toujours identique.
struct Choices(u64);

impl Choices {
    fn below(&mut self, count: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) as usize % count
    }

    fn of<'t>(&mut self, texts: &[&'t str]) -> &'t str {
        texts[self.below(texts.len())]
    }
}

const PATHS: [&str; 13] = [
    "/etc/sudoers",
    "/etc/sudoers",
    "/etc/passwd",
    "/etc/group",
    "/etc/plus",
    "/etc/regles.d",
    "/etc/regles.d/un",
    "/etc/regles.d/deux",
    "/etc/regles.d/a.b",
    "/etc/autres.d",
    "/etc/autres.d/un",
    "/tmp/autre",
    "/dev/null",
];

const LINES: [&str; 16] = [
    "%equipe ALL=/usr/bin/a",
    "%sudo,%autre ALL=NOPASSWD: ALL",
    "recrue,%sudo web01=/usr/bin/id",
    "%sudo ailleurs=ALL",
    "admin ALL=!x",
    "%equipe ALL=!x",
    "X ALL=ALL",
    "Defaults a, b=c",
    "@include /etc/plus",
    "@include plus",
    "@include /tmp/autre",
    "@includedir /etc/regles.d",
    "@includedir autres.d",
    "equipe:x:1000:admin",
    "equipe:x:7:recrue,admin",
    "admin:x:1001:7::/:/bin/sh",
];

fn change_at_random(files: &mut Vfs, author: &Author<'_>, choices: &mut Choices) {
    let (path, other) = (choices.of(&PATHS), choices.of(&PATHS));
    // Une demande refusée ne change rien : c'est aussi un cas à vérifier.
    let _ = match choices.below(12) {
        0..=3 => {
            let lines = choices.below(4);
            let text: String = (0..lines)
                .map(|_| format!("{}\n", choices.of(&LINES)))
                .collect();
            write(files, author, path, &text, choices.below(2) == 0)
        }
        4 => files.remove(path, author),
        5 | 6 => files.rename(path, other, author),
        7 => files.symlink(other, path, author),
        8 => files.create_directory(path, 0o755, author),
        9 => files.remove_directory(path, author),
        10 => files.set_mode(path, 0o600, author),
        _ => files.set_owner(path, Some(1000), Some(27), FinalLink::Follow, author),
    };
}

/// Trois cents suites de vingt changements, lus tantôt après chacun, tantôt après plusieurs, par un ou plusieurs utilisateurs.
#[test]
fn des_changements_au_hasard_sont_lus_comme_sans_rien_garder() {
    let mut choices = Choices(7_301);
    let users = [recrue(), admin(), Credentials::root()];
    let mut seen = std::collections::BTreeSet::new();
    for game in 0..300 {
        let mut world = base();
        for step in 0..20 {
            change_files(&mut world, |files, author| {
                change_at_random(files, author, &mut choices);
            });
            let host = world.host(world.attacker());
            for who in &users {
                if choices.below(3) > 0 {
                    let expected = anew(host, who);
                    assert_eq!(kept(host, who), expected, "partie {game}, étape {step}");
                    assert_eq!(
                        kept(host, who),
                        expected,
                        "relue, partie {game}, étape {step}"
                    );
                    seen.insert(expected.0);
                }
            }
        }
    }
    assert!(seen.len() > 1_000, "{} réponses différentes", seen.len());
}
