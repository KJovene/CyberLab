//! Travail que la référence ne compte pas : une ligne qui traite de longs textes le compte, une ligne ordinaire presque pas.

use super::terminal;
use crate::commands::{CommandContext, CommandResult};
use crate::testing::{FakeCommand, Terminal};

/// Part de la limite que chacune des 10 000 commandes d'un script peut dépenser.
const SHARE_OF_A_COMMAND: u64 = 128 * 1024 * 1024 / 10_000;

/// Terminal dont la commande `reste` donne le travail que la ligne peut encore faire.
fn counting_terminal() -> Terminal {
    terminal().with_commands([FakeCommand {
        name: "reste",
        run: |context: &mut CommandContext<'_>| {
            let left = context.uncounted_left().to_string();
            Ok(CommandResult::success(left))
        },
    }])
}

/// Travail de `command`, dont les sorties se perdent.
fn work_of(terminal: &mut Terminal, command: &str) -> u64 {
    let mut left = |line: &str| -> u64 { terminal.print(line).parse().unwrap() };
    let before = left(": > /dev/null 2>&1; reste");
    let after = left(&format!("{command} > /dev/null 2>&1; reste"));
    before - after
}

#[test]
fn une_commande_ordinaire_ne_compte_presque_rien() {
    let mut terminal = counting_terminal();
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

/// Chacune arrêtait la page plusieurs secondes, répétée 10 000 fois. `least` : ce que son texte doit compter au moins, le
/// temps qu'elle prend divisé par celui d'un caractère.
#[test]
fn une_commande_au_texte_demesure_compte_son_travail() {
    let mut terminal = counting_terminal();
    for line in [
        "N=$(printf '%0900000d' 0); export N",
        "L=$(echo {1..1000}); export L=\"$L $L $L $L\"",
        "B=$(printf '%900000s' x); export B",
        "A=a/; for i in {1..18}; do A=$A$A; done; export A",
    ] {
        terminal.run(line);
    }
    let mut too_low = Vec::new();
    for (command, least) in [
        (": $N", 900_000 / 160),
        ("echo \"$N\" > f", 900_000 / 240),
        (": $B", 900_000 / 16),
        (": $L", 4_000 * 8),
        (": $(echo $L)", 4_000 * 8),
        ("cat \"$N\"", 900_000 / 160),
        ("\"$N\"", 900_000 / 160),
        ("cat $A", 262_144 * 2),
        ("[ -f $A ]", 262_144 * 2),
        (": < $A", 262_144 * 2),
        ("curl http://10.10.0.10/$A", 262_144 * 2),
        ("export \"$N\"", 900_000 / 16),
        ("export", 1_800_000 / 16),
        ("umask $N", 900_000 / 16),
        ("printf %d \"$N\"", 900_000 / 16),
        ("printf '%.300f %.300f' 1e308 1e-300", 2_000),
        ("echo -e \"$N\"", 900_000 / 40),
        (": ${N%x*}", 900_000 / 40),
        (": {a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}", 256 * 16),
        ("nmap $L", 4_000 * 24),
        ("type $L", 4_000 * 8),
    ] {
        let work = work_of(&mut terminal, command);
        if work < least {
            too_low.push(format!("{command} : {work} au lieu de {least}"));
        }
    }
    assert!(too_low.is_empty(), "{too_low:#?}");
}

/// Un message cité par un script est écrit une fois, sans être recopié pour chacun de ses débuts.
#[test]
fn un_long_message_d_un_script_ne_compte_que_sa_longueur() {
    let mut terminal = counting_terminal();
    terminal.run("N=$(printf '%0900000d' 0); export N");
    let work = work_of(&mut terminal, "bash -c 'cat \"$N\"' 2> e");
    assert!((900_000 / 160..900_000 / 8).contains(&work), "{work}");
}
