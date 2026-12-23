//! `umask` : droits retirés aux fichiers créés.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};
use crate::text::{is_number, without_leading_zeros};

const PERMISSIONS: u32 = 0o777;

static MANUAL: Manual = Manual {
    synopsis: &["umask [-S] [masque]"],
    description: &[
        "Les fichiers que tu crées partent des droits 666 (et les dossiers de 777), moins les bits du masque. Avec le masque par défaut 022, un nouveau fichier a les droits 644 (rw-r--r--).",
        "Le masque vaut pour le shell en cours : il revient à 022 dans une nouvelle session.",
    ],
    options: &[
        ("-S", "affiche le masque en symbolique (u=rwx,g=rx,o=rx)."),
        (
            "-p",
            "affiche la commande qui redonne ce masque (umask 0022).",
        ),
    ],
    examples: &[
        ("umask", "affiche le masque, par exemple 0022."),
        (
            "umask 077",
            "les prochains fichiers ne seront lisibles que par toi.",
        ),
        ("umask -S", "le même masque, en lettres."),
    ],
    not_simulated: None,
    see_also: &["chmod", "mkdir"],
};

pub(in crate::commands) struct Umask;

/// Forme d'affichage du masque.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Display {
    Octal,
    /// `-S` : `u=rwx,g=rx,o=rx`
    Symbolic,
    /// `-p` : la commande qui redonne ce masque.
    Command,
}

impl Command for Umask {
    fn name(&self) -> &'static str {
        "umask"
    }

    fn summary(&self) -> &'static str {
        "Affiche ou change le masque des droits des nouveaux fichiers."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let mut display = Display::Octal;
        let mut specs = Vec::new();
        for argument in context.arguments() {
            match argument.as_str() {
                "-S" if specs.is_empty() => display = Display::Symbolic,
                "-p" if specs.is_empty() => display = Display::Command,
                option if specs.is_empty() && is_option(option) => {
                    return Ok(CommandResult::unsupported_option("umask", option));
                }
                _ => specs.push(argument),
            }
        }
        let Some(spec) = specs.first() else {
            return Ok(CommandResult::success(shown(context.umask(), display)));
        };
        // Un masque symbolique est lu clause par clause, jusqu'à la première invalide.
        let is_symbolic = spec.starts_with(['u', 'g', 'o', 'a', '+', '-', '=', ',']);
        let work = if is_symbolic {
            spec.len() as u64
        } else {
            cost::number(spec)
        };
        context.charge_uncounted(work)?;
        let umask = match new_umask(spec, context.umask()) {
            Ok(umask) => umask,
            Err(message) => {
                return Ok(CommandResult::failure(format!("bash: umask: {message}"), 1));
            }
        };
        context.set_umask(umask);
        // Avec `-S`, bash montre le nouveau masque.
        let output = if display == Display::Symbolic {
            shown(umask, display)
        } else {
            String::new()
        };
        Ok(CommandResult::success(output))
    }
}

/// Option, sauf `-r…`, `-w…`, `-x…` : un masque symbolique.
fn is_option(argument: &str) -> bool {
    let is_symbolic = matches!(argument.get(..2), Some("-r" | "-w" | "-x"));
    argument.len() > 1 && argument.starts_with('-') && !is_symbolic
}

fn shown(umask: u32, display: Display) -> String {
    match display {
        Display::Octal => format!("{umask:04o}\n"),
        Display::Command => format!("umask {umask:04o}\n"),
        Display::Symbolic => {
            let allowed = !umask & PERMISSIONS;
            let class = |shift: u32| -> String {
                let bits = allowed >> shift;
                [(4, 'r'), (2, 'w'), (1, 'x')]
                    .into_iter()
                    .filter(|(bit, _)| bits & bit != 0)
                    .map(|(_, letter)| letter)
                    .collect()
            };
            format!("u={},g={},o={}\n", class(6), class(3), class(0))
        }
    }
}

/// Masque donné en octal (`077`) ou par les droits laissés (`u=rwx,go=rx`) ; sinon, le refus de bash.
fn new_umask(spec: &str, umask: u32) -> Result<u32, String> {
    if is_number(spec) {
        let value = match without_leading_zeros(spec) {
            "" => Some(0),
            digits => u32::from_str_radix(digits, 8).ok(),
        };
        let value = value.filter(|value| *value <= PERMISSIONS);
        return value.ok_or_else(|| format!("{spec}: octal number out of range"));
    }
    match allowed_after(spec, !umask & PERMISSIONS) {
        Some(allowed) => Ok(!allowed & PERMISSIONS),
        None => {
            let after_classes = spec.trim_start_matches(['u', 'g', 'o', 'a']);
            let wrong = after_classes.chars().next().or_else(|| spec.chars().next());
            Err(format!(
                "`{}': invalid symbolic mode operator",
                wrong.map(String::from).unwrap_or_default()
            ))
        }
    }
}

/// Droits laissés après des clauses comme celles de `chmod` (`u+w`, `go-rx`, `g=u`), séparées par des virgules ;
/// `None` si l'une est invalide.
fn allowed_after(spec: &str, mut allowed: u32) -> Option<u32> {
    for clause in spec.split(',') {
        let rest = clause.trim_start_matches(['u', 'g', 'o', 'a']);
        let classes = &clause[..clause.len() - rest.len()];
        let mask = class_mask(classes);
        let mut rest = rest;
        if rest.is_empty() {
            return None;
        }
        while let Some(operator) = rest.chars().next() {
            if !matches!(operator, '+' | '-' | '=') {
                return None;
            }
            rest = &rest[1..];
            let (bits, after) = permissions(rest, allowed);
            rest = after;
            let value = bits & mask;
            allowed = match operator {
                '+' => allowed | value,
                '-' => allowed & !value,
                _ => (allowed & !mask) | value,
            };
        }
    }
    Some(allowed)
}

/// Bits des classes `u`, `g` et `o` ; toutes si aucune n'est donnée, ou avec `a`.
fn class_mask(classes: &str) -> u32 {
    if classes.is_empty() || classes.contains('a') {
        return PERMISSIONS;
    }
    let masks = [('u', 0o700), ('g', 0o070), ('o', 0o007)];
    let present = masks
        .into_iter()
        .filter(|(class, _)| classes.contains(*class));
    present.fold(0, |mask, (_, bits)| mask | bits)
}

/// Droits qui suivent un opérateur, pour toutes les classes, et ce qui reste de la clause. `g=u` copie les droits d'une
/// classe ; `s` et `t` ne changent aucun droit d'un masque.
fn permissions(text: &str, allowed: u32) -> (u32, &str) {
    let copied = [('u', 6), ('g', 3), ('o', 0)];
    if let Some((_, shift)) = copied
        .into_iter()
        .find(|(class, _)| text.starts_with(*class))
    {
        let bits = (allowed >> shift) & 0o7;
        return ((bits << 6) | (bits << 3) | bits, &text[1..]);
    }
    let rest = text.trim_start_matches(['r', 'w', 'x', 'X', 's', 't']);
    let letters = &text[..text.len() - rest.len()];
    let bits = letters.chars().fold(0, |bits, letter| {
        bits | match letter {
            'r' => 0o444,
            'w' => 0o222,
            // Un masque vaut pour les dossiers aussi : `X` y est `x`.
            'x' | 'X' => 0o111,
            _ => 0,
        }
    });
    (bits, rest)
}
