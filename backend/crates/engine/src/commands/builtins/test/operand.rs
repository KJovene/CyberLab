//! Opérateurs de `test` : ce que vérifie chacun.

use std::cmp::Ordering;

use super::expression::{Evaluation, TestError};
use crate::limits::cost;
use crate::text::{common_length, digits_length, trim, without_leading_zeros};
use crate::vfs::{NodeInfo, NodeKind};

const SETUID: u32 = 0o4000;
const SETGID: u32 = 0o2000;
const STICKY: u32 = 0o1000;

/// Opérateurs de fichiers à un opérande.
const FILE_TESTS: [&str; 18] = [
    "-e", "-f", "-d", "-s", "-r", "-w", "-x", "-L", "-h", "-p", "-S", "-b", "-c", "-O", "-G", "-u",
    "-g", "-k",
];
/// Connus de bash, pas simulés.
const UNSUPPORTED_TESTS: [&str; 2] = ["-t", "-N"];
const BINARY_OPERATORS: [&str; 14] = [
    "=", "==", "!=", "<", ">", "-eq", "-ne", "-lt", "-le", "-gt", "-ge", "-nt", "-ot", "-ef",
];

/// Opérateur à un opérande. `-a` l'est aussi à la place d'un opérande (`[ -a f ]` : comme `-e`).
pub(super) fn is_unary(operator: &str) -> bool {
    FILE_TESTS.contains(&operator)
        || UNSUPPORTED_TESTS.contains(&operator)
        || matches!(operator, "-z" | "-n" | "-a")
}

pub(super) fn is_binary(operator: &str) -> bool {
    BINARY_OPERATORS.contains(&operator)
}

impl Evaluation<'_, '_> {
    pub(super) fn unary(&self, operator: &str, operand: &str) -> Result<bool, TestError> {
        match operator {
            "-z" => return Ok(operand.is_empty()),
            "-n" => return Ok(!operand.is_empty()),
            _ if UNSUPPORTED_TESTS.contains(&operator) => return Err(self.unsupported(operator)),
            _ if operand.is_empty() => return Ok(false),
            _ => {}
        }
        let who = self.context.credentials();
        let path = self.resolve(operand);
        let files = self.context.files();
        let info = files.stat(&path, who);
        if matches!(operator, "-L" | "-h") {
            // La référence a regardé ce que le lien désigne avant lui : ce chemin compte dans le travail de la ligne.
            let link = files.lstat(&path, who);
            return Ok(link.is_ok_and(|link| link.kind() == NodeKind::Symlink));
        }
        let Ok(info) = info else {
            return Ok(false);
        };
        let permissions = info.permissions();
        let mode = permissions.mode();
        Ok(match operator {
            "-e" | "-a" => true,
            "-f" => info.kind() == NodeKind::File && info.device().is_none(),
            "-d" => info.kind() == NodeKind::Directory,
            "-s" => info.size() > 0,
            "-r" => permissions.readable_by(who),
            "-w" => permissions.writable_by(who),
            "-x" => info.executable_by(who),
            "-c" => info.device().is_some(),
            "-O" => permissions.owner() == who.uid(),
            "-G" => permissions.group() == who.gid(),
            "-u" => mode & SETUID != 0,
            "-g" => mode & SETGID != 0,
            "-k" => mode & STICKY != 0,
            // Ni tubes nommés, ni sockets, ni périphériques blocs.
            _ => false,
        })
    }

    pub(super) fn binary(
        &self,
        left: &str,
        operator: &str,
        right: &str,
    ) -> Result<bool, TestError> {
        let file = |operand: &str| self.file(operand);
        Ok(match operator {
            "=" | "==" => self.is_same(left, right),
            "!=" => !self.is_same(left, right),
            "<" => self.compare(left, right).is_lt(),
            ">" => self.compare(left, right).is_gt(),
            // Comme bash : `-nt` est vrai si le second fichier manque, `-ot` si c'est le premier.
            "-nt" => match (file(left), file(right)) {
                (Some(left), Some(right)) => left.mtime_ms() > right.mtime_ms(),
                (left, _) => left.is_some(),
            },
            "-ot" => match (file(left), file(right)) {
                (Some(left), Some(right)) => left.mtime_ms() < right.mtime_ms(),
                (_, right) => right.is_some(),
            },
            "-ef" => match (file(left), file(right)) {
                (Some(left), Some(right)) => left.ino() == right.ino(),
                _ => false,
            },
            _ => {
                let (left, right) = (self.integer(left)?, self.integer(right)?);
                match operator {
                    "-eq" => left == right,
                    "-ne" => left != right,
                    "-lt" => left < right,
                    "-le" => left <= right,
                    "-gt" => left > right,
                    "-ge" => left >= right,
                    _ => return Err(self.unsupported(operator)),
                }
            }
        })
    }

    fn is_same(&self, left: &str, right: &str) -> bool {
        left.len() == right.len() && self.compare(left, right).is_eq()
    }

    /// Ordre de deux textes, celui de leurs octets.
    fn compare(&self, left: &str, right: &str) -> Ordering {
        let same = common_length(left, right);
        self.note(cost::scanned(same));
        left.as_bytes()[same..].cmp(&right.as_bytes()[same..])
    }

    fn resolve(&self, operand: &str) -> String {
        let mut work = 0;
        let path = self.context.resolve_counting(operand, &mut work);
        self.note(work);
        path
    }

    /// Fichier désigné par un opérande, liens suivis ; `None` s'il est introuvable ou inaccessible.
    fn file(&self, operand: &str) -> Option<NodeInfo> {
        if operand.is_empty() {
            return None;
        }
        let path = self.resolve(operand);
        self.context
            .files()
            .stat(&path, self.context.credentials())
            .ok()
    }

    /// Entier de 64 bits, blancs autour permis.
    fn integer(&self, operand: &str) -> Result<i64, TestError> {
        let text = trim(operand);
        let digits = text.strip_prefix(['+', '-']).unwrap_or(text);
        let length = digits_length(digits);
        self.note(cost::read(operand.len() - text.len()) + cost::scanned(length));
        let value = if length > 0 && length == digits.len() {
            let sign = &text[..text.len() - digits.len()];
            // Des zéros sans fin ne se calculent pas ; il reste toujours un chiffre à lire.
            let significant = without_leading_zeros(digits);
            self.note(cost::scanned(length - significant.len()));
            self.note(cost::measured(significant.len()));
            format!("{sign}0{significant}").parse().ok()
        } else {
            None
        };
        value.ok_or_else(|| self.error(&format!("{operand}: integer expression expected")))
    }
}
