//! Travail que la référence ne compte pas : une ligne qui traite de longs textes le compte, une ligne ordinaire presque pas.
//!
//! Les tables donnent, pour une commande, le moins et le plus qu'elle peut compter. Ces nombres viennent d'une mesure :
//! `engine-wasm/tests/support/measure.mjs` donne le temps de chacune, tel que les 128 Mi unités d'une ligne durent moins de
//! 3 secondes. Un coût retiré ou changé sort de la table.

use super::terminal;
use crate::commands::{CommandContext, CommandResult};
use crate::testing::{
    FakeCommand, NO_PASSWORD, START_MS, Terminal, administered_by_player, web_server,
};
use crate::vfs::{Author, Credentials, WriteMode};

/// Part de la limite que chacune des 10 000 commandes d'un script peut dépenser.
const SHARE_OF_A_COMMAND: u64 = 128 * 1024 * 1024 / 10_000;

/// Longs textes, un par contenu : des chiffres, des lettres, des blancs, des retours à la ligne, des chemins.
const TEXTS: &[(&str, u64, u64)] = &[
    (": $N", 24_000, 28_000),
    (r#": "$N""#, 980, 1_100),
    (r#": "a$N""#, 980, 1_100),
    (": $L", 35_000, 39_000),
    (": $B", 50_000, 57_000),
    (r#": "$(echo "$W")""#, 3_900, 4_500),
    (r#": "$(echo "$R")""#, 18_000, 21_000),
    (r#": $(echo "$W")"#, 19_000, 22_000),
    (r#": $(echo "$E")"#, 19_000, 22_000),
    (": ${absente:-LONG}", 6_100, 6_800),
    (": ${N%x*}", 5_700, 6_400),
    (": ${N#*x}", 5_700, 6_400),
    (": ${N%0}", 4_100, 4_600),
    (": ${N%$N}", 15_000, 18_000),
    ("X=$W; X+=a", 700, 780),
    (": $(IFS=$W; : $L)", 250_000, 280_000),
    ("X=1; X=1; X=1; X=1; X=1; X=1; X=1; X=1", 260, 290),
    ("A=1 B=1 C=1 D=1 :", 440, 500),
    ("A=1 A=1 A=1 A=1 :", 270, 310),
    ("X=~:~:~:~:~:~:~:~", 170, 200),
    ("X=~LONG", 970, 1_100),
    (": {1..1000}", 42_000, 48_000),
    (": {LONG,a}", 6_200, 7_000),
    (": {a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}", 16_000, 19_000),
    (
        ": {1..2}{1..2}{1..2}{1..2}{1..2}{1..2}{1..2}",
        11_000,
        13_000,
    ),
    (r#"echo "$W" > f"#, 3_400, 3_900),
    (
        r#"echo "$V" "$V" "$V" "$V" '' '' '' '' | :"#,
        29_000,
        34_000,
    ),
    (
        r#"bash -c "cat grand; cat grand; cat grand; cat grand; cat grand" | :"#,
        34_000,
        39_000,
    ),
    (
        r#"bash -c ': "$(cat grand; cat grand; cat grand; cat grand; cat grand)"'"#,
        37_000,
        41_000,
    ),
    (r#""$P""#, 180_000, 210_000),
    (r#"cat "$P""#, 180_000, 210_000),
    (r#": < "$P""#, 360_000, 410_000),
    (r#": > "$P""#, 180_000, 210_000),
    (r#"bash "$P""#, 180_000, 210_000),
    ("cat grand", 2_700, 3_100),
    ("cat < grand", 2_800, 3_200),
    (": < grand", 740, 830),
    ("cat grand | cat", 6_800, 7_700),
    ("cat grand > f", 4_800, 5_500),
    (": > f > f > f > f > f > f > f > f", 820, 920),
    (
        ": < texte < texte < texte < texte < texte < texte < texte < texte",
        840,
        940,
    ),
    (r#"bash -c 'cat "$M"' 2> e"#, 11_000, 13_000),
    (r#"bash -c 'cat "$W"' 2> e"#, 23_000, 27_000),
    (r#"bash -c ':' "$N""#, 4_300, 4_800),
    (r#"bash -c ':' "$N" "$N""#, 8_400, 9_400),
    (r#"bash -c ': "$@"' "$N" "$N""#, 9_400, 11_000),
    (r#"bash -c ': "$*"' "$N" "$N""#, 12_000, 14_000),
    (
        r#"bash -c ': "$*$*$*$*$*$*$*$*$*$*$*$*$*$*$*$*"' {1..1000}"#,
        62_000,
        69_000,
    ),
    (r#"cd "$P""#, 180_000, 210_000),
    (r#"[ -f "$P" ]"#, 170_000, 200_000),
    (r#"[ "$N" -eq 1 ]"#, 15_000, 18_000),
    (r#"[ "$B" -eq 1 ]"#, 140_000, 160_000),
    (r#"[ "$W" = "$W" ]"#, 4_500, 5_100),
    (r#"type "$P""#, 180_000, 210_000),
    (r#"type -"$O""#, 63_000, 71_000),
    (r#"which -"$O""#, 40_000, 45_000),
    ("type {1..64}", 9_400, 11_000),
    ("PATH=$P type x", 180_000, 200_000),
    (r#"echo -e "$W""#, 4_400, 4_900),
    (r#"echo -e "$E""#, 4_400, 4_900),
    (r#"echo -e "$F""#, 27_000, 30_000),
    (r#"export "$W""#, 63_000, 71_000),
    (r#"export "$N""#, 1_900, 2_200),
    (r#"export X="$W""#, 3_400, 3_800),
    ("export a{1..100}=1", 10_000, 12_000),
    ("export", 490_000, 550_000),
    ("env", 33_000, 38_000),
    (r#"unset "$W""#, 63_000, 71_000),
    ("unset {a..z}", 1_200, 1_500),
    (r#"umask "$N""#, 11_000, 13_000),
    (r#"umask "$O""#, 63_000, 71_000),
    (r#"umask "$C""#, 78_000, 87_000),
    (r#"umask "$I"x"#, 2_500, 2_800),
    ("umask +r-r+r-r+r-r+r-r+r-r+r-r+r-r+r-r", 57, 65),
    (r#"history "$N""#, 11_000, 13_000),
    (r#"printf "$W""#, 16_000, 19_000),
    (r#"printf "$F""#, 310_000, 350_000),
    (r#"printf %b "$E""#, 8_500, 9_500),
    (r#"printf %b "$F""#, 28_000, 32_000),
    (r#"printf %d "$N""#, 11_000, 13_000),
    (r#"printf %d "0x$N""#, 33_000, 38_000),
    (r#"printf %d "$B""#, 100_000, 120_000),
    (r#"printf %d "a$W""#, 3_400, 3_800),
    (r#"printf %f "$N""#, 51_000, 57_000),
    (r#"printf %f "$I""#, 7_500, 8_400),
    (r#"printf %f "0x$N""#, 73_000, 81_000),
    (r#"printf %f "1e$I""#, 27_000, 31_000),
    ("printf %.300f 1e300", 1_700, 2_000),
    ("printf %.99999f 1", 2_400, 2_800),
    (r#"printf "%${N}d" 1"#, 33_000, 38_000),
    (r#"printf "%.${N}d" 1"#, 33_000, 38_000),
    (r#"printf %s "$W""#, 5_400, 6_100),
    (r#"printf '%*d' "$N" 1"#, 11_000, 13_000),
    ("printf '%99999d' 1", 850, 950),
    ("printf '%.0s' {1..1000}", 50_000, 56_000),
    ("printf %d {1..1000}", 67_000, 75_000),
    ("printf %.3d {1..1000}", 71_000, 79_000),
    ("printf %f {1..1000}", 81_000, 91_000),
    ("printf %b {1..1000}", 56_000, 62_000),
    (
        "printf %d%d%d%d%d%d%d%d%d%d%d%d%d%d%d%d%d%d%d%d%d%d%d%d",
        370,
        420,
    ),
    (r#"kill "$N""#, 13_000, 15_000),
    (r#"kill -"$N" 1"#, 3_800, 4_300),
    (r#"kill -l "$N""#, 13_000, 15_000),
    ("kill -l {1..64}", 3_000, 3_400),
    (r#"ps -p "$N""#, 46_000, 51_000),
    (r#"ps -p "$Q""#, 24_000, 27_000),
    (r#"ps -p "$B""#, 93_000, 110_000),
    ("ps aux", 2_400, 2_800),
    ("ps -u x", 410, 470),
    ("ps ax | ps ax | ps ax | ps ax", 7_600, 8_500),
    (r#"ps "$W""#, 65_000, 73_000),
    (r#"[ -f "$N" ]"#, 7_400, 8_300),
    (r#"ps -C "$N""#, 69_000, 78_000),
    (r#"ps a"$W""#, 120_000, 150_000),
    (r#"ps -"$W""#, 65_000, 73_000),
    (r#"cat "$W" | ps ax"#, 15_000, 18_000),
    (r#"nmap "$W""#, 11_000, 13_000),
    (r#"nmap -"$V" x"#, 16_000, 19_000),
    (r#"nmap -p "$N" 10.10.0.10"#, 13_000, 15_000),
    (r#"nmap -p "$Q" 10.10.0.10"#, 11_000, 14_000),
    ("nmap 10.10.0.0/24", 1_900, 2_200),
    (r#"curl "$W""#, 31_000, 36_000),
    (r#"curl "a:$W""#, 11_000, 13_000),
    (r#"curl -d "$W" 10.10.0.10"#, 19_000, 22_000),
    (r#"curl -d "$D" 10.10.0.10"#, 380_000, 430_000),
    (r#"curl -H "a: $W" 10.10.0.10"#, 2_500, 2_900),
    (r#"curl "10.10.0.10/$P""#, 330_000, 380_000),
    (r#"cat -"$K""#, 160_000, 180_000),
    (r#"curl -"$S" x"#, 170_000, 200_000),
    (r#"echo -"$K""#, 32_000, 36_000),
    (r#"id -"$K""#, 38_000, 43_000),
    (r#"ps "$W"x"#, 120_000, 150_000),
    (r#"sudo -"$U""#, 64_000, 72_000),
    (r#"sudo "$P"x"#, 190_000, 220_000),
    (r#"sudo "$Z"x"#, 2_500, 2_900),
    (r#"curl -X "$W" 10.10.0.10"#, 11_000, 13_000),
    (r#"curl -H "a:$B" 10.10.0.10"#, 49_000, 55_000),
    (r#"curl "10.10.0.10/$P"x"#, 330_000, 380_000),
    (r#"curl "10.10.0.10/?$D""#, 380_000, 430_000),
    (r#"curl "10.10.0.10/?$H""#, 10_000, 12_000),
    ("curl -H{1..200}:1 10.10.0.10", 17_000, 20_000),
    ("curl -d{1..200} 10.10.0.10", 11_000, 13_000),
    ("ps -p{1..200}", 15_000, 18_000),
    ("ps -C{1..200}", 16_000, 19_000),
    ("nmap -p{1..200}", 12_000, 15_000),
    (r#"test -f "$P""#, 170_000, 200_000),
    (r#""$P"x"#, 360_000, 410_000),
    (r#": "${N}["*"#, 980, 1_100),
    (r#"submit "$B""#, 96_000, 110_000),
    (": /tmp/v*[0-9]", 2_700, 3_100),
    (": */x/y/z", 630, 700),
    (": /tmp/*", 2_700, 3_100),
    (": {1..200}*", 35_000, 40_000),
    (": [$W]*", 16_000, 18_000),
    (": [LONG]*", 3_900, 4_400),
    (": $Y*", 8_500, 9_500),
    (": */../*/../*/../*", 26_000, 30_000),
    ("sudo -k", 35, 39),
    (r#"su "$W""#, 2_500, 2_800),
    ("id", 120, 150),
];

/// Trois mille variables, copiées ou montrées.
const VARIABLES: &[(&str, u64, u64)] = &[
    (": $(X=1)", 14_000, 16_000),
    ("bash -c :", 14_000, 16_000),
    ("env", 25_000, 29_000),
    ("export", 20_000, 23_000),
    ("X=1 | X=1 | X=1 | X=1", 57_000, 64_000),
    ("X=1 env", 26_000, 29_000),
];

/// Deux mille comptes, quatre mille groupes et de longues règles.
const ACCOUNTS: &[(&str, u64, u64)] = &[
    ("echo >> /etc/passwd; id lea", 1_000_000, 1_200_000),
    ("id root", 110_000, 130_000),
    ("id", 120, 150),
    ("sudo id", 180_000, 210_000),
    (r#"sudo x "$W""#, 18_000_000, 21_000_000),
    ("sudo x a", 23_000, 26_000),
    ("echo >> /etc/sudoers; sudo id", 120_000, 140_000),
    ("sudo -l", 37_000, 42_000),
    ("ps -u root", 1_400, 1_700),
    ("su lea", 35, 39),
];

/// Terminal dont la commande `reste` donne le travail que la ligne peut encore faire.
fn counting(terminal: Terminal) -> Terminal {
    terminal.with_commands([FakeCommand {
        name: "reste",
        run: |context: &mut CommandContext<'_>| {
            let left = context.uncounted_left().to_string();
            Ok(CommandResult::success(left))
        },
    }])
}

/// Travail de `command`. Ses sorties se perdent, sauf si elle les redirige elle-même.
fn work_of(terminal: &mut Terminal, command: &str) -> u64 {
    let mut left = |line: &str| -> u64 {
        let output = terminal.print(line);
        output.lines().last().unwrap().parse().unwrap()
    };
    let quiet = if command.contains('>') {
        ""
    } else {
        " > /dev/null 2>&1"
    };
    let before = left("reste");
    before - left(&format!("{command}{quiet}; reste"))
}

/// Vérifie une table ; `LONG` y est un texte écrit de 3 000 lettres.
fn check(terminal: &mut Terminal, table: &[(&str, u64, u64)]) {
    let mut wrong = Vec::new();
    for (command, least, most) in table {
        let work = work_of(terminal, &command.replace("LONG", &"a".repeat(3_000)));
        if !(*least..=*most).contains(&work) {
            wrong.push(format!("{command} : {work}, pas entre {least} et {most}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn une_commande_ordinaire_ne_compte_presque_rien() {
    let mut terminal = counting(terminal());
    terminal
        .run("for i in {1..50}; do echo \"ligne $i : du texte\"; done > texte; X='un deux trois'");
    for command in [
        "echo a b c",
        "echo \"$X\" $X ${X%trois} ${#X} $((3 * 4))",
        "cat texte",
        "cat < texte",
        "cat texte | cat -n",
        "echo logs/*.log {a,b}{1..3}",
        "X=$(cat mission.txt)",
        "[ -f mission.txt ]",
        "printf '%5s %-5s %d %.2f\\n' a b 3 4.5",
        "export X='un deux trois'",
        "cd notes",
        "id",
        "sudo -k",
        "ps aux",
        "which cat bash",
        "absente",
        "cat absent",
        "for i in {1..20}; do :; done",
        "nmap 10.10.0.10",
        "curl http://10.10.0.10/",
    ] {
        let work = work_of(&mut terminal, command);
        assert!(work < SHARE_OF_A_COMMAND, "{command} : {work}");
    }
}

#[test]
fn les_longs_textes_comptent_selon_ce_qui_en_est_lu() {
    let mut terminal = counting(terminal());
    for (name, piece, doublings) in [
        ("I", "1", 18),
        ("W", "w", 18),
        ("V", "v", 18),
        ("O", "a", 18),
        ("E", "é", 17),
        ("C", "+,", 15),
        ("F", "\\n", 16),
        ("D", "a=b&", 15),
        ("P", "a/", 17),
        ("K", "n", 18),
        ("S", "s", 18),
        ("U", "k", 18),
        ("H", "%41", 14),
        ("M", "bash: x\n", 12),
        ("R", "\n", 18),
    ] {
        let double = format!("{name}=${name}${name}");
        terminal.run(&format!(
            "{name}='{piece}'; for i in {{1..{doublings}}}; do {double}; done; export {name}"
        ));
    }
    for line in [
        "N=$(printf '%0400000d' 0); B=$(printf '%400000s' ''); export N B",
        "L=$(echo {1..1000}); export L=\"$L $L $L $L\"; Q=$(printf '%s,' $L); export Q=${Q%,}",
        "Z=$(printf 'd/%.0s' {1..1000}); Y=$(printf '[[:alpha:]]%.0s' {1..300}); export Y Z",
        "echo \"${W%w}\" > grand; echo x > texte; V=${V%v}",
        "for i in {1..500}; do echo > /tmp/.f$i; done; for i in {1..100}; do echo > /tmp/v$i; done",
    ] {
        assert_eq!(terminal.run(line).stderr(), "", "{line}");
    }
    let root = Credentials::root();
    let author = Author::new(&root, START_MS);
    let deep = format!("/home/recrue{}", "/d".repeat(1_000));
    terminal
        .files_mut()
        .create_directories(&deep, 0o755, 0o755, &author)
        .unwrap();
    check(&mut terminal, TEXTS);
}

#[test]
fn les_copies_des_variables_comptent_selon_leur_nombre() {
    let mut terminal = counting(terminal());
    terminal.run("export v{1..1000}=1; export w{1..1000}=1; export x{1..1000}=1");
    check(&mut terminal, VARIABLES);
}

#[test]
fn les_grands_fichiers_de_comptes_et_de_regles_comptent() {
    let mut terminal = counting(Terminal::on(administered_by_player(), web_server()));
    let root = Credentials::root();
    let author = Author::new(&root, START_MS);
    let accounts = (0..2_000).map(|i| format!("u{i}:x:{}:1001::/home/u:/bin/sh\n", 3_000 + i));
    let groups = (0..4_000).map(|i| format!("g{i}:x:{}:root\n", 5_000 + i));
    let rule = format!(
        "recrue ALL=({}root) {}/a\n",
        "u,".repeat(300),
        "/a,/b*c,".repeat(300)
    );
    for (path, text) in [
        ("/etc/passwd", accounts.collect::<String>()),
        ("/etc/group", groups.collect()),
        (
            "/etc/sudoers",
            format!("{NO_PASSWORD}{rule}{}", "X ALL=ALL\n".repeat(90)),
        ),
    ] {
        let files = terminal.files_mut();
        files
            .write(path, &text, WriteMode::Append, 0o644, &author)
            .unwrap();
    }
    terminal.run("W=w; for i in {1..18}; do W=$W$W; done; sudo -s");
    check(&mut terminal, ACCOUNTS);
}

/// Un message cité par un script est écrit une fois, sans être recopié pour chacun de ses débuts.
#[test]
fn un_long_message_d_un_script_ne_compte_que_sa_longueur() {
    let mut terminal = counting(terminal());
    terminal.run("N=$(printf '%0900000d' 0); export N");
    let work = work_of(&mut terminal, "bash -c 'cat \"$N\"' 2> e");
    assert!((900_000 / 160..900_000 / 8).contains(&work), "{work}");
}

/// Des comptes au bout d'un long chemin : chacun de ses dossiers est traversé à chaque lecture.
#[test]
fn le_chemin_des_comptes_compte_selon_sa_longueur() {
    let mut terminal = counting(terminal());
    let root = Credentials::root();
    let author = Author::new(&root, START_MS);
    let deep = "/d".repeat(1_000);
    let files = terminal.files_mut();
    let accounts = files.read("/etc/passwd", &root).unwrap().to_owned();
    files
        .create_directories(&deep, 0o755, 0o755, &author)
        .unwrap();
    let moved = format!("{deep}/passwd");
    files
        .write(&moved, &accounts, WriteMode::Replace, 0o644, &author)
        .unwrap();
    let near = work_of(&mut terminal, "id");
    let files = terminal.files_mut();
    files.remove("/etc/passwd", &author).unwrap();
    files.symlink(&moved, "/etc/passwd", &author).unwrap();
    let far = work_of(&mut terminal, "id");
    assert!((7_500..8_200).contains(&(far - near)), "{near} {far}");
}
