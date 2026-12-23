//! `umask` : droits retirés aux fichiers créés.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};
use crate::text::{is_number, without_leading_zeros};

const PERMISSIONS: u32 = 0o777;
/// Travail de lire une clause d'un masque symbolique, en plus de ses caractères.
const CLAUSE_COST: u64 = 1;
/// Travail d'un opérateur, en plus de ses droits.
const OPERATOR_COST: u64 = 1;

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
        let (umask, work) = new_umask(spec, context.umask());
        context.charge_uncounted(work)?;
        let umask = match umask {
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

/// Masque donné en octal (`077`) ou par les droits laissés (`u=rwx,go=rx`) ; sinon, le refus de bash. Et le travail de le
/// lire, en caractères.
fn new_umask(spec: &str, umask: u32) -> (Result<u32, String>, u64) {
    if is_number(spec) {
        let value = match without_leading_zeros(spec) {
            "" => Some(0),
            digits => u32::from_str_radix(digits, 8).ok(),
        };
        let value = value.filter(|value| *value <= PERMISSIONS);
        let value = value.ok_or_else(|| format!("{spec}: octal number out of range"));
        return (value, cost::digits(spec));
    }
    match allowed_after(spec, !umask & PERMISSIONS) {
        Ok(allowed) => (Ok(!allowed & PERMISSIONS), cost_of_clauses(spec)),
        Err(Refused { clauses, unread }) => {
            let after_classes = split_classes(spec).1;
            let wrong = after_classes.chars().next().or_else(|| spec.chars().next());
            let wrong = wrong.map(String::from).unwrap_or_default();
            let refusal = format!("`{wrong}': invalid symbolic mode operator");
            let search = 2 * cost::copied(unread);
            (Err(refusal), search + cost_of_clauses(clauses))
        }
    }
}

/// Travail de lire des clauses, en caractères.
fn cost_of_clauses(clauses: &str) -> u64 {
    let count = |wanted| cost::count(clauses, wanted);
    let operators = count(b'+') + count(b'-') + count(b'=');
    cost::read(clauses.len()) + operators * OPERATOR_COST + count(b',') * CLAUSE_COST
}

/// Clause invalide.
struct Refused<'a> {
    /// Ce qui a été lu, jusqu'à l'erreur.
    clauses: &'a str,
    /// Longueur du reste de la clause, où seule sa virgule a été cherchée.
    unread: usize,
}

/// Droits laissés après des clauses comme celles de `chmod` (`u+w`, `go-rx`, `g=u`), séparées par des virgules.
fn allowed_after(spec: &str, mut allowed: u32) -> Result<u32, Refused<'_>> {
    let mut end = 0;
    for clause in spec.split(',') {
        end += clause.len();
        let refused = |unread: usize| Refused {
            clauses: &spec[..end - unread],
            unread,
        };
        let (classes, mut rest) = split_classes(clause);
        let mask = class_mask(classes);
        if rest.is_empty() {
            return Err(refused(0));
        }
        while let Some(operator) = rest.bytes().next() {
            if !matches!(operator, b'+' | b'-' | b'=') {
                return Err(refused(rest.len()));
            }
            let (bits, after) = permissions(&rest[1..], allowed);
            rest = after;
            let value = bits & mask;
            allowed = match operator {
                b'+' => allowed | value,
                b'-' => allowed & !value,
                _ => (allowed & !mask) | value,
            };
        }
        // La virgule qui suit.
        end += 1;
    }
    Ok(allowed)
}

/// Classes qui commencent une clause, et ce qui les suit.
fn split_classes(clause: &str) -> (&str, &str) {
    let is_class = |byte: u8| matches!(byte, b'u' | b'g' | b'o' | b'a');
    let length = clause.bytes().position(|byte| !is_class(byte));
    clause.split_at(length.unwrap_or(clause.len()))
}

/// Bits des classes `u`, `g` et `o` ; toutes si aucune n'est donnée, ou avec `a`.
fn class_mask(classes: &str) -> u32 {
    let bits = |class: u8| match class {
        b'u' => 0o700,
        b'g' => 0o070,
        b'o' => 0o007,
        _ => PERMISSIONS,
    };
    let mask = classes.bytes().fold(0, |mask, class| mask | bits(class));
    if classes.is_empty() {
        PERMISSIONS
    } else {
        mask
    }
}

/// Droits qui suivent un opérateur, pour toutes les classes, et ce qui reste de la clause. `g=u` copie les droits d'une
/// classe ; `s` et `t` ne changent aucun droit d'un masque.
fn permissions(text: &str, allowed: u32) -> (u32, &str) {
    let copied = match text.as_bytes().first() {
        Some(b'u') => Some(6),
        Some(b'g') => Some(3),
        Some(b'o') => Some(0),
        _ => None,
    };
    if let Some(shift) = copied {
        let bits = (allowed >> shift) & 0o7;
        return ((bits << 6) | (bits << 3) | bits, &text[1..]);
    }
    let is_right = |byte: u8| matches!(byte, b'r' | b'w' | b'x' | b'X' | b's' | b't');
    let length = text.bytes().position(|byte| !is_right(byte));
    let (letters, rest) = text.split_at(length.unwrap_or(text.len()));
    let bits = |letter: u8| match letter {
        b'r' => 0o444,
        b'w' => 0o222,
        // Un masque vaut pour les dossiers aussi : `X` y est `x`.
        b'x' | b'X' => 0o111,
        _ => 0,
    };
    (
        letters.bytes().fold(0, |all, letter| all | bits(letter)),
        rest,
    )
}
